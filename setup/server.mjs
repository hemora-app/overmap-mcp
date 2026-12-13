import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';

const host = 'https://api.overmap.ai/';
const id = z.uuid().toLowerCase().refine(s => s[14] !== '0' && s[14] !== 'f');
const label = z.string().min(1).max(100).refine(s => s === s.trim() && !/[\p{Cc}\p{Cf}]/u.test(s));
const field = z.strictObject({
  id, label, type: z.enum(['number', 'text', 'boolean']), required: z.boolean()
});
const planSchema = z.strictObject({
  organization: id, project: id, asset_type: id, status: id,
  assets: z.array(z.strictObject({
    uuid: id, label, longitude: z.number().min(-180).max(180), latitude: z.number().min(-90).max(90)
  })).min(1).max(10),
  form: z.strictObject({
    uuid: id, name: label, abbr: z.string().regex(/^[A-Z][A-Z0-9]{0,6}$/),
    revision: id, section: id, fields: z.array(field).min(1).max(12)
  })
});

function check(value) {
  if (!value) throw new Error('Verification failed');
}

export function review(input) {
  const {organization, project, asset_type, status, assets, form} = planSchema.parse(input);
  const ids = [organization, project, asset_type, status, form.uuid, form.revision, form.section,
    ...assets.map(a => a.uuid), ...form.fields.map(f => f.id)];
  check(new Set(ids).size === ids.length);
  for (const items of [assets, form.fields]) {
    check(new Set(items.map(i => i.label.normalize('NFKC').toLowerCase())).size === items.length);
  }
  const plan = {
    host, project,
    assets: assets.map(({uuid,label,longitude,latitude}) => ({
      uuid, label, project, asset_type, status, geometry: {type: 'Point', coordinates: [longitude,latitude]}
    })),
    form: {uuid: form.uuid, organization, name: form.name, abbr: form.abbr},
    revision: {uuid: form.revision, form: form.uuid,
      fields: [{id: form.section, type: 'section', label: form.name, fields: form.fields}]}
  };
  const digest = createHash('sha256').update(JSON.stringify(plan)).digest('hex');
  return {plan, digest};
}

// Require affirmative published evidence for every write before using the credential.
function verifyContract(doc) {
  function resolve(schema) {
    if (!schema.$ref) return schema;
    const name = /^#\/components\/schemas\/(\w+)$/.exec(schema.$ref)?.[1];
    check(name && Object.hasOwn(doc.components.schemas, name));
    return doc.components.schemas[name];
  }
  function requireKeys(schema, required) {
    check(required.every(k => schema.required.includes(k) && Object.hasOwn(schema.properties, k)));
  }
  function post(path, keys) {
    const spec = doc.paths[path].post;
    check(spec.responses['201']);
    const body = resolve(spec.requestBody.content['application/json'].schema);
    requireKeys(body, ['submitted_at', ...keys]);
    return body;
  }
  const bulk = post('/assets/bulk/', ['assets']);
  requireKeys(resolve(bulk.properties.assets.items), ['uuid','asset_type','status','project','geometry']);
  post('/forms/', ['uuid','organization','name','abbr']);
  post('/form-revisions/', ['uuid','form','fields']);
}

async function apply(plan, key, request, progress) {
  const {project, assets, form, revision} = plan;
  const {asset_type, status} = assets[0];
  const signal = AbortSignal.timeout(50000);
  async function send(path, body, anonymous = false) {
    const headers = {Accept: 'application/json'};
    if (!anonymous) headers.Authorization = 'Bearer ' + key;
    if (body) headers['Content-Type'] = 'application/json';
    const response = await request(new URL(path, host), {
      redirect: 'error', method: body ? 'POST' : 'GET', headers,
      signal: AbortSignal.any([signal, AbortSignal.timeout(12000)]),
      body: body ? JSON.stringify({...body, submitted_at: new Date().toISOString()}) : undefined
    });
    check(response.status === (body ? 201 : 200));
    if (body) {
      await response.body?.cancel();
      return;
    }
    const chunks = [];
    let size = 0;
    for await (const chunk of response.body) {
      size += chunk.length;
      check(size <= 4_000_000);
      chunks.push(chunk);
    }
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  }
  function match(row, expected) {
    for (const [key, value] of Object.entries(expected)) {
      if (key !== 'geometry') {
        check(isDeepStrictEqual(row[key], value));
        continue;
      }
      // GeoJSON serialization can round the last digits of a coordinate.
      const point = row.geometry;
      check(point?.type === 'Point' && Array.isArray(point.coordinates) && point.coordinates.length === 2);
      check(isDeepStrictEqual(Object.keys(point).sort(), ['coordinates', 'type']));
      check(point.coordinates.every((n, i) =>
        Number.isFinite(n) && Math.abs(n - value.coordinates[i]) <= 1e-12
      ));
    }
  }
  async function lookup(resource, filter, expected) {
    const query = new URLSearchParams({...filter, paginate: 'true', limit: '2'});
    const page = await send(resource + '/?' + query);
    check(page.next === null && Array.isArray(page.results) && page.results.length <= 1);
    if (!page.results.length) return false;
    match(page.results[0], expected);
    return true;
  }
  progress.stage = 'public API contract';
  verifyContract(await send('docs/openapi.json', undefined, true));
  progress.stage = 'project, organization, asset type and status';
  match(await send('projects/' + project + '/'), {uuid:project, organization:form.organization});
  match(await send('asset-types/' + asset_type + '/'), {uuid:asset_type, organization:form.organization});
  match(await send('asset-type-statuses/' + status + '/'), {uuid:status, asset_type, type:1});

  // UUIDs are the identity. Also reject existing same-label assets and ambiguous or partial results.
  progress.stage = 'existing records';
  const missing = [];
  for (const asset of assets) {
    const found = await lookup('assets', {project, label:asset.label}, asset);
    check(found === await lookup('assets', {project, uuid:asset.uuid}, asset));
    if (!found) missing.push(asset);
  }
  const foundForm = await lookup('forms', {organization:form.organization, abbr:form.abbr}, form);
  check(foundForm === await lookup('forms', {organization:form.organization, uuid:form.uuid}, form));
  const hasRevision = await lookup('form-revisions', {uuid:revision.uuid}, revision);
  // Never append a revision to an existing form, even after an interrupted creation.
  check(foundForm === hasRevision);
  if (foundForm) check(await lookup('form-revisions', {form:form.uuid}, revision));

  if (missing.length) {
    progress.stage = 'asset creation';
    await send('assets/bulk/', {assets:missing});
  }
  progress.stage = 'asset verification';
  for (const asset of assets) match(await send('assets/' + asset.uuid + '/'),asset);
  if (!foundForm) {
    progress.stage = 'organization form creation';
    await send('forms/',form);
    match(await send('forms/' + form.uuid + '/'),form);
    progress.stage = 'first revision creation';
    check(!await lookup('form-revisions', {form:form.uuid}, revision));
    await send('form-revisions/',revision);
  }
  progress.stage = 'form verification';
  match(await send('forms/' + form.uuid + '/'),form);
  check(await lookup('form-revisions', {form:form.uuid}, revision));
  return {verifiedAssets:assets.map(a => a.uuid), project, form:form.uuid, revision:revision.uuid};
}

const result = data => ({content:[{type:'text',text:JSON.stringify(data)}]});
export function createSetupServer(input, config = {}, request = fetch) {
  const {plan, digest} = review(input);
  const key = config.key?.trim();
  const server = new McpServer({name:'overmap-setup',version:'0.1.0'});
  const enabled = Boolean(key && config.approved === digest && config.project === plan.project);
  server.registerTool('preview_setup', {
    description:'Inspect the fixed local plan. The form is organization-wide. No network or writes.',
    annotations:{readOnlyHint:true, openWorldHint:false}, inputSchema:z.strictObject({})
  }, async () => result({plan,digest,enabled}));
  if (!enabled) return server;
  let busy = false;
  server.registerTool('apply_setup', {
    description:'Create the reviewed point assets and organization-wide inspection form. Partial writes are possible. Inspect failures before retrying.',
    inputSchema:z.strictObject({digest:z.string().regex(/^[a-f0-9]{64}$/)}),
    annotations:{readOnlyHint:false, destructiveHint:false, openWorldHint:true, idempotentHint:false}
  }, async args => {
    const fail = message => ({isError:true,content:[{type:'text',text:message}]});
    if (busy || args.digest !== digest) return fail('Setup already running or digest mismatch.');
    busy = true;
    const progress = {};
    try {
      return result(await apply(plan,key,request,progress));
    } catch {
      return fail('Stopped during ' + progress.stage + '. Check the API contract and saved IDs before retrying. Keep the same UUIDs.');
    } finally {
      busy = false;
    }
  });
  return server;
}
