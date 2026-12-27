#!/usr/bin/env node
import {openCatalog} from './core/catalog.js';
import {mapMetrics, validateMetricsRecipe, MappingError} from './core/recipes.js';
import {isDeepStrictEqual} from 'node:util';
import {browserSessions} from './core/browser-sessions.js';
import {snapshots,pruneSnapshots} from './core/snapshots.js';
import { requestNativeImage } from './core/embedded-images.js';
import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import { isIP } from 'node:net';
import { fileURLToPath } from 'node:url';
import { environmentWithDotEnv, loadConfig, publicAppConfig, resolveRuntimeConfig } from './core/config.js';
import { discoverPlugins, disposePlugins, pluginMap, validatePanels } from './core/plugin-registry.js';
import { discoverScreenTypes } from './core/screen-type-registry.js';
import { jsonResponse } from './core/providers.js';
import { authorizeAdmin, configRevision, extractDesign, isAllowedApplicationHost, mergeDesign, writableConfigPath, writeConfigAtomic } from './core/admin-config.js';
import { buildSetupReport, discoverCastDevices, testPluginConnection } from './core/setup.js';
import { publicAsset, extensionMetadata, validateSchema } from './core/extensions.js';
import { pluginLibrary, pluginInstances, changePluginConfig } from './core/plugin-admin.js';
import { deliveryReport, changeDelivery, deliveryTarget } from './core/delivery.js';
import { discoverCastProtocols } from './core/cast-protocol-registry.js';
import { configurationView, patchConfiguration, safeConfigurationError } from './core/ai-config.js';
import { authenticateDevice, changeDeviceConfig, devicePublicConfig, deviceReport, deviceScope } from './core/devices.js';
import { createNativeScenes } from './core/native-scene.js';
import { adapterCatalog, adapterFor, adapterOptions, discoverDisplayAdapters, encodeAdapterResult, safeAdapterContext, validateAdapterDevices } from './core/display-adapters.js';
import { installDisplayPackage, MAX_PACKAGE_BYTES, removeDisplayPackage, unpackDisplayPackage, zipFiles } from './core/display-packages.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PUBLIC_DIR = path.join(ROOT, 'public');
const PLUGINS_DIR = path.join(ROOT, 'plugins');
const SCREEN_TYPES_DIR = path.join(ROOT, 'screen-types');
const DISPLAY_ADAPTERS_DIR = path.join(ROOT, 'display-adapters');

const CONTENT_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.woff2': 'font/woff2',
  '.mp4': 'video/mp4',
  '.webp': 'image/webp',
};

function securityHeaders(res, displayContent = null) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  const images=displayContent ? 'http: https:' : 'https:';
  const frames=displayContent?.join(' ') || '';
  res.setHeader('Content-Security-Policy', `default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: ${images}; connect-src 'self'; media-src 'self'; frame-src 'self'${frames ? ' '+frames : ''}; frame-ancestors 'self'`);
}

async function sendFile(res, filePath, cache = false) {
  let data;
  try { data = await fs.readFile(filePath); }
  catch (error) {
    if (error.code === 'ENOENT' || error.code === 'ENOTDIR') return jsonResponse(res, 404, { error: { code: 'ASSET_NOT_FOUND', message: 'Requested file is unavailable' } });
    throw error;
  }
  res.writeHead(200, {
    'Content-Type': CONTENT_TYPES[path.extname(filePath)] || 'application/octet-stream',
    'Content-Length': data.length,
    'Cache-Control': cache ? 'public, max-age=300' : 'no-store',
  });
  res.end(data);
}

async function readBytes(req, limit) {
  const chunks=[];let size=0;
  for await(const chunk of req){size+=chunk.length;if(size>limit)throw Object.assign(new Error('Upload exceeds its size limit'),{statusCode:413});chunks.push(chunk);}
  return Buffer.concat(chunks,size);
}

async function readBody(req, limit = 512 * 1024) {
  const chunks = [];
  let bytes = 0;
  for await (const chunk of req) {
    bytes += chunk.length;
    if (bytes > limit) throw Object.assign(new Error(limit === 512 * 1024 ? 'Request body exceeds 512 KiB' : 'Request body exceeds ' + limit + ' bytes'), { statusCode: 413, code: 'BODY_TOO_LARGE' });
    chunks.push(chunk);
  }
  if (!bytes) return {};
  let body;
  try {
    body = JSON.parse(Buffer.concat(chunks, bytes).toString('utf8'));
  } catch {
    throw Object.assign(new Error('Request body must be valid JSON'), { statusCode: 400, code: 'INVALID_JSON' });
  }
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw Object.assign(new Error('Request body must be a JSON object'), { statusCode: 400, code: 'INVALID_JSON' });
  }
  return body;
}

function sourceFailure(error) {
  if (error instanceof MappingError) return error.message;
  if (error?.code === 'SOURCE_FILE_UNAVAILABLE') return 'Source file unavailable. Check the path and read permissions.';
  if (error?.code === 'INVALID_SOURCE_JSON') return 'Invalid JSON file. Check commas, quotes and brackets.';
  const message = error?.message;
  if (/timeout|timed out/i.test(message)) return 'timeout';
  if (/401|403/.test(message)) return 'authorization';
  if (/429/.test(message)) return 'quota';
  return 'provider or schema';
}

function acceptsJson(req) {
  return String(req.headers['content-type'] || '').split(';', 1)[0].trim().toLowerCase() === 'application/json';
}

export async function createApp(options = {}) {
  const cwd = options.cwd || ROOT;
  const runtimeEnv = options.env === undefined ? environmentWithDotEnv(cwd) : options.env;
  const loaded = options.loadedConfig || loadConfig({ cwd, env: runtimeEnv, configPath: options.configPath });
  const context = { root: ROOT, configDir: loaded.configDir, logger: options.logger || console };
  let runtimeConfig = loaded.config;
  let rawConfig = loaded.rawConfig || JSON.parse(JSON.stringify(loaded.config));
  // Validate edits without reading providers. Existing broken mappings stay
  // repairable in Plugins and cannot prevent startup or unrelated saves.
  function resolvePluginEdits(nextRaw) {
    const next = resolveRuntimeConfig(nextRaw, runtimeEnv);
    for (const [id, settings] of Object.entries(next.plugins)) {
      if ((settings.type || id) !== 'metrics' || settings.recipe === undefined) continue;
      const previous = rawConfig.plugins[id];
      const proposed = nextRaw.plugins[id];
      const activating = settings.enabled !== false && ['file-json', 'http-json'].includes(settings.provider)
        && (previous?.enabled === false || previous?.provider !== proposed.provider);
      if (!activating && previous?.type === proposed.type && isDeepStrictEqual(previous?.recipe, proposed.recipe)) continue;
      // Use the literal draft so that placeholders cannot become display text.
      validateMetricsRecipe(proposed.recipe);
    }
    return next;
  }
  let configPath = loaded.configPath;
  let displayAdapters = await discoverDisplayAdapters({builtin:DISPLAY_ADAPTERS_DIR,config:runtimeConfig,configDir:context.configDir});
  validateAdapterDevices(runtimeConfig,displayAdapters);
  const removedAdapterIds=new Set();
  let adapterInstallInProgress=false;
  let screenTypes = await discoverScreenTypes({ screenTypesDir: SCREEN_TYPES_DIR, config: runtimeConfig, configDir: loaded.configDir });
  let screenTypesById = new Map(screenTypes.map(type => [type.id, type]));
  let byId = new Map();
  const reads = new Map();
  const sessions = browserSessions();
  const paired = runtimeEnv.CASTBOARD_PRIVATE_DISPLAYS === '1';
  const prune = () => pruneSnapshots(context.configDir);
  await prune();
  const sweep = setInterval(prune,3600000);
  sweep.unref();
  const screenRequests = Object.create(null);
  const clients = new Map();
  const deviceDiagnostics = new Map();
  const deviceRequests = new Map();
  function clientAddress(req) {
    const socket=req.socket.remoteAddress?.replace(/^::ffff:/,'');
    const forwarded=req.headers['x-castboard-receiver'];
    return runtimeConfig.server.trustedProxyAddresses?.includes(socket) && typeof forwarded==='string' && isIP(forwarded) ? forwarded : req.socket.remoteAddress;
  }
  context.getPlugin = id => byId.get(id);
  context.getBranding=()=>runtimeConfig.branding;
  context.read = async (id, request = {}) => {
    const plugin = byId.get(id);
    if (!plugin?.getData) throw new Error(`Source is unavailable: ${id}`);
    const key = `${id}:${request.url?.search || ''}`;
    const entry = reads.get(key) || {};
    if (entry.pending) return entry.pending;
    const cacheMs = runtimeConfig.plugins[id]?.cacheMs || 0;
    if (cacheMs && entry.expiresAt > Date.now()) return entry.value;
    const settings = runtimeConfig.plugins[id];
    const snapshot = request.url?.search ? null : snapshots(context.configDir,id,settings);
    entry.id = id;
    entry.attempt = Date.now();
    entry.pending = Promise.resolve().then(() => plugin.getData(request)).then(async value => {
      validateSchema(value, plugin.dataSchema, `Plugin ${id} data`);
      if (value?.stale === true && ['metrics','status-board'].includes(plugin.type)) {
        entry.failure='stale observation';
        return value;
      }
      entry.success = Date.now();
      entry.failure = null;
      entry.value = value;
      if (snapshot) await snapshot.save(value,entry.success).catch(()=>{entry.failure='cache write';});
      // A paired screen can retry as soon as the account or speaker returns.
      // Spotify's own rate-limit backoff still applies inside the provider.
      entry.expiresAt = settings.provider === 'spotify-connect' && value?.status !== 'ready'
        ? 0 : Date.now() + cacheMs;
      if (settings.maxAgeMs && value?.observedAt) entry.expiresAt=Math.min(entry.expiresAt,Date.parse(value.observedAt)+settings.maxAgeMs);
      return value;
    }).catch(async error => {
      entry.failure = sourceFailure(error);
      const ttl = settings?.staleMs;
      if (!entry.success && snapshot) {
        const saved=await snapshot.read().catch(()=>null);
        if (saved) { entry.success=saved.success; entry.value=saved.value; }
      }
      if (['metrics','status-board'].includes(plugin.type) && Number.isSafeInteger(ttl) && ttl > 0 && ttl <= 86400000 && entry.success && Date.now()-entry.success <= ttl) {
        return {...entry.value, stale:true, lastSuccess:new Date(entry.success).toISOString()};
      }
      throw error;
    }).finally(() => { entry.pending = null; });
    if (reads.size >= 256 && !reads.has(key)) reads.delete(reads.keys().next().value);
    reads.set(key, entry);
    return entry.pending;
  };
  context.action = (id, payload, request = {}) => runAction(id, payload, request);
  let plugins = await discoverPlugins({ pluginsDir: PLUGINS_DIR, config: loaded.config, context });
  byId = pluginMap(plugins);
  let disposed = false;
  const dispose = async () => { if (disposed) return; disposed = true; clearInterval(sweep); reads.clear(); nativeScenes.dispose(); await disposePlugins(plugins); };

  let publicConfig = publicAppConfig(runtimeConfig, plugins, screenTypes);

  async function runAction(id, body, request = {}) {
    const plugin = byId.get(id);
    if (!plugin?.action) throw Object.assign(new Error('This plugin does not support actions'), {statusCode:422});
    if (plugin.actionSchemas) {
      if (!body || typeof body.action !== 'string' || !Object.hasOwn(plugin.actionSchemas, body.action)) throw Object.assign(new Error('Unsupported action'), {statusCode:422});
      try { validateSchema(body, plugin.actionSchemas[body.action], `Action ${body.action}`); }
      catch (error) { error.statusCode=422; throw error; }
    }
    const result = await plugin.action(body, request);
    for (const key of reads.keys()) if (key.startsWith(`${id}:`)) reads.delete(key);
    return result;
  }
  const nativeScenes = createNativeScenes({getConfig:()=>runtimeConfig,getPlugin:id=>byId.get(id),getScreenType:id=>screenTypesById.get(id),read:context.read,action:runAction});

  function adminPayload() {
    return {
      revision: configRevision(rawConfig),
      design: extractDesign(rawConfig),
      catalog: {
        plugins: plugins.filter(plugin => plugin.hasWidget).map(plugin => ({ id: plugin.id, type: plugin.type, name: plugin.name, ...extensionMetadata(plugin) })),
        sources: plugins.filter(plugin => plugin.getData).map(plugin => ({ id: plugin.id, type: plugin.type, name: plugin.name, ...extensionMetadata(plugin) })),
        screenTypes: screenTypes.map(type => ({ id: type.id, name: type.name, ...extensionMetadata(type) })),
      },
    };
  }

  let pluginSaveInProgress=false;
  const deliveriesInProgress = new Set();
  const server = http.createServer(async (req, res) => {
    securityHeaders(res);
    let url;
    try {
      try {
        url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
      } catch {
        return jsonResponse(res, 400, { error: { code: 'INVALID_REQUEST_TARGET', message: 'Request target is invalid' } });
      }
      const displayPage=url.pathname==='/' || url.pathname==='/admin-preview' || /^\/device-view\/[a-z][a-z0-9-]*$/.test(url.pathname) || Object.values(runtimeConfig.screens).some(screen=>screen.path===url.pathname);
      if(displayPage && req.method==='GET') {
        const origins=new Set();
        const allow=value=>{try{const target=new URL(value);if(['http:','https:'].includes(target.protocol) && !target.username && !target.password)origins.add(target.origin);}catch{}};
        for(const plugin of plugins.filter(plugin=>plugin.type==='web-page'))allow(plugin.publicConfig().url);
        for(const screen of Object.values(runtimeConfig.screens))for(const panel of screen.panels || [])if(byId.get(panel.plugin)?.type==='web-page')allow(panel.options?.url);
        securityHeaders(res,url.pathname==='/admin-preview'?['http:','https:']:[...origins]);
      }
      const publicHostname = runtimeConfig.server.publicUrl ? new URL(runtimeConfig.server.publicUrl).hostname : null;
      const allowedHosts = [...(runtimeConfig.server.allowedHosts || []), ...(publicHostname ? [publicHostname] : [])];
      if (!isAllowedApplicationHost(req.headers.host, allowedHosts)) {
        return jsonResponse(res, 421, { error: { code: 'HOST_NOT_ALLOWED', message: 'Request host is not allowed' } });
      }
      // Explicit runtime capability. A saved dashboard cannot enable the sample writer.
      if (options.makerSample && ['/admin/maker','/admin/maker.js','/admin/maker.css','/api/admin/maker'].includes(url.pathname)) {
        if (!authorizeAdmin(req,runtimeConfig)) return jsonResponse(res,403,{ok:false});
        if (url.pathname !== '/api/admin/maker') {
          if (req.method !== 'GET') return jsonResponse(res,405,{ok:false});
          const asset = url.pathname === '/admin/maker' ? 'maker.html' : path.basename(url.pathname);
          return await sendFile(res,path.join(PUBLIC_DIR,asset));
        }
        if (!isDeepStrictEqual(runtimeConfig.plugins.readings, loaded.config.plugins.readings)) {
          return jsonResponse(res,409,{ok:false});
        }
        if (req.method === 'POST') {
          if (req.headers.origin !== url.origin) return jsonResponse(res,403,{ok:false});
          if (!acceptsJson(req)) return jsonResponse(res,415,{ok:false});
          await options.makerSample.send(await readBody(req,256));
        } else if (req.method !== 'GET') return jsonResponse(res,405,{ok:false});
        return jsonResponse(res,200,options.makerSample.read());
      }
      if (runtimeConfig.admin?.enabled !== false && req.method === 'GET') {
        if (url.pathname === '/admin/recipes.js') return await sendFile(res, path.join(ROOT, 'src/core/recipes.js'));
        if (url.pathname === '/admin/recipe-preview.js') return await sendFile(res, path.join(PUBLIC_DIR, 'recipe-preview.js'));
      }
      if (runtimeConfig.admin?.enabled!==false && req.method==='GET' && ['/admin/catalog','/admin/catalog.js'].includes(url.pathname)) {
        return await sendFile(res,path.join(PUBLIC_DIR,url.pathname.endsWith('.js')?'catalog.js':'catalog.html'));
      }
      if (req.method==='GET' && url.pathname==='/api/admin/recipes') {
        if (!authorizeAdmin(req,runtimeConfig)) return jsonResponse(res,403,{ok:false});
        const key=await fs.readFile(path.join(ROOT,'catalog','publisher.pub'));
        const signed=JSON.parse(await fs.readFile(path.join(ROOT,'catalog','signed.json'),'utf8'));
        const entries=openCatalog(signed,key).map(entry=>({...entry,...mapMetrics(entry.recipe,entry.fixture)}));
        return jsonResponse(res,200,{entries,installed:Object.keys(rawConfig.plugins),revision:configRevision(rawConfig)});
      }
      const viewer = paired && sessions.get(req,runtimeConfig);
      if (paired && req.method==='GET' && ['/admin/pair','/admin/pair.js'].includes(url.pathname)) {
        return await sendFile(res,path.join(PUBLIC_DIR,url.pathname.endsWith('.js')?'pair.js':'pair.html'));
      }
      if (paired && url.pathname==='/api/view-session' && req.method==='POST') {
        if (!acceptsJson(req) || req.headers['sec-fetch-site']==='cross-site') return jsonResponse(res,403,{ok:false});
        const body=await readBody(req);
        if (body.logout) { sessions.end(req,res); return jsonResponse(res,200,{ok:true}); }
        const screenPath=sessions.create(req,res,runtimeConfig,body.display,body.key);
        return jsonResponse(res,200,{ok:true,path:screenPath});
      }
      if (paired && (['/api/runtime-config','/api/config','/api/client-status'].includes(url.pathname) || url.pathname.startsWith('/api/plugins/'))) {
        if (!viewer) return jsonResponse(res,401,{error:{message:'Pair this browser at /admin/pair'}});
        if (req.method==='GET' && ['/api/config','/api/runtime-config'].includes(url.pathname)) {
          const scoped = devicePublicConfig(runtimeConfig,publicConfig,viewer);
          for (const plugin of scoped.plugins) {
            const grants = runtimeConfig.plugins[plugin.id]?.browserGrants;
            if (plugin.config.controllable && grants && !grants.includes('action')) plugin.config.controllable = false;
          }
          return jsonResponse(res,200,scoped);
        }
      }
      if (req.method==='GET' && url.pathname==='/api/admin/inspector' && authorizeAdmin(req,runtimeConfig)) return jsonResponse(res,200,publicConfig);
      if (req.method==='GET' && runtimeConfig.admin?.enabled!==false && ['/admin/inspector','/inspector.js'].includes(url.pathname)) {
        return await sendFile(res,path.join(PUBLIC_DIR,url.pathname.endsWith('.js')?'inspector.js':'inspector.html'));
      }
      if(url.pathname==='/api/admin/display-adapters/example' && req.method==='GET') {
        if(!authorizeAdmin(req,runtimeConfig))return jsonResponse(res,403,{error:{message:'Display plugins require admin access'}});
        const dir=path.join(DISPLAY_ADAPTERS_DIR,'.examples/monochrome'),files=new Map();
        for(const name of ['adapter.json','adapter.mjs','README.md','LICENSE'])files.set(name,await fs.readFile(path.join(dir,name)));
        const zip=zipFiles(files);res.writeHead(200,{'Content-Type':'application/zip','Content-Length':zip.length,'Content-Disposition':'attachment; filename="castboard-monochrome-example.zip"'});res.end(zip);return;
      }
      if (url.pathname === '/api/admin/display-adapters') {
        if(!authorizeAdmin(req,runtimeConfig))return jsonResponse(res,403,{error:{message:'Display plugin management requires admin access'}});
        const payload=()=>({ok:true,adapters:adapterCatalog(displayAdapters,runtimeConfig)});
        if(req.method==='GET')return jsonResponse(res,200,payload());
        if(req.method!=='POST')return jsonResponse(res,405,{error:{message:'Use GET or POST'}});
        const adminOrigin=runtimeConfig.server.publicUrl?new URL(runtimeConfig.server.publicUrl).origin:url.origin;
        if(req.headers['sec-fetch-site']==='cross-site' || req.headers.origin && ![url.origin,adminOrigin].includes(req.headers.origin))return jsonResponse(res,403,{error:{message:'Open display plugins from your Castboard admin page before making changes'}});
        if(adapterInstallInProgress || pluginSaveInProgress)return jsonResponse(res,409,{error:{message:'Another change is being saved. Try again shortly.'}});
        adapterInstallInProgress=true;
        try {
          let installed;
          if(String(req.headers['content-type'] || '').split(';')[0]==='application/zip') {
            if(req.headers['x-castboard-trust-package']!=='yes')return jsonResponse(res,422,{error:{message:'Confirm that you trust this package before installing it'}});
            const zip=await readBytes(req,MAX_PACKAGE_BYTES),{manifest}=unpackDisplayPackage(zip);
            if(removedAdapterIds.has(manifest.id))return jsonResponse(res,409,{error:{message:'Restart Castboard before reinstalling a removed plugin so its previous code is unloaded'}});
            try{installed=await installDisplayPackage({zip,configDir:context.configDir,existing:displayAdapters});}
            catch(error){if(error.requiresRestart)removedAdapterIds.add(manifest.id);throw error;}
          } else if(acceptsJson(req)) {
            const body=await readBody(req);
            if(body.action!=='remove')return jsonResponse(res,422,{error:{message:'Unknown display plugin operation'}});
            await removeDisplayPackage({id:body.id,adapters:displayAdapters,config:runtimeConfig,configDir:context.configDir});
            removedAdapterIds.add(body.id);
          } else return jsonResponse(res,415,{error:{message:'Upload a ZIP display plugin'}});
          displayAdapters=await discoverDisplayAdapters({builtin:DISPLAY_ADAPTERS_DIR,config:runtimeConfig,configDir:context.configDir});
          return jsonResponse(res,200,{...payload(),...(installed?{installed}:{})});
        } finally {adapterInstallInProgress=false;}
      }
      if (url.pathname === '/api/admin/devices') {
        if (!authorizeAdmin(req,runtimeConfig)) return jsonResponse(res,403,{error:{message:'Display management requires admin access'}});
        const payload = () => ({ok:true,revision:configRevision(rawConfig),rendererConfigured:Boolean(runtimeConfig.embedded?.rendererUrl),devices:deviceReport(runtimeConfig,plugins,screenTypes,deviceDiagnostics),adapters:adapterCatalog(displayAdapters,runtimeConfig),screens:Object.entries(runtimeConfig.screens).map(([id,screen])=>({
          id,title:screen.title||id,
          nativeIssues:deviceReport({...runtimeConfig,devices:{preview:{screenId:id}}},plugins,screenTypes)[0].nativeIssues
        })),publicUrl:runtimeConfig.embedded?.publicUrl || runtimeConfig.server.publicUrl || ''});
        if (req.method === 'GET') return jsonResponse(res,200,payload());
        if (req.method !== 'POST') return jsonResponse(res,405,{error:{message:'Use GET or POST'}});
        if (!acceptsJson(req)) return jsonResponse(res,415,{error:{message:'Display changes require JSON'}});
        const body = await readBody(req);
        if (pluginSaveInProgress || adapterInstallInProgress || body.revision !== configRevision(rawConfig)) return jsonResponse(res,409,{error:{message:'Settings changed. Refresh displays before saving.'}});
        pluginSaveInProgress=true;
        try {
          const requestedAdapter=adapterFor(displayAdapters,body.device || rawConfig.devices?.[body.id] || {});
          const adapterChanged=body.action==='create' || body.device?.adapter && body.device.adapter!==(rawConfig.devices?.[body.id]?.adapter || 'standard');
          const defaults=adapterChanged?{...requestedAdapter.defaults,options:requestedAdapter.defaultOptions || {}}:{};
          const changed=changeDeviceConfig(rawConfig,body,defaults);
          const nextConfig=resolveRuntimeConfig(changed.config, runtimeEnv);
          validateAdapterDevices(nextConfig,displayAdapters);
          const nextPath=writableConfigPath(configPath,path.dirname(configPath));
          await writeConfigAtomic(nextPath,changed.config);
          rawConfig=changed.config;runtimeConfig=nextConfig;configPath=nextPath;context.configDir=path.dirname(nextPath);
          nativeScenes.reset(body.id);deviceDiagnostics.delete(body.id);
          return jsonResponse(res,200,{...payload(),...(changed.token?{connectionKey:changed.token}:{}),applied:true});
        } finally { pluginSaveInProgress=false; }
      }
      const deviceMatch=url.pathname.match(/^\/api\/devices\/([a-z][a-z0-9-]{0,63})\/(config|bootstrap|scene|events|frame|touch|ack|images\/[0-9]{1,2}|plugins\/([a-z][a-z0-9-]*)\/(data|action|stream))$/);
      if (deviceMatch) {
        const [,id,operation,pluginId]=deviceMatch;
        const device=authenticateDevice(runtimeConfig,id,req.headers.authorization);
        const adapter=adapterFor(displayAdapters,device),adapterContext=safeAdapterContext(adapter,device,id);
        const input=async()=>{
          if(!device.touch)throw Object.assign(new Error('Touch is disabled for this display'),{statusCode:403});
          if(!adapter.hooks.decodeInput){if(!acceptsJson(req))throw Object.assign(new Error('Touch events require JSON'),{statusCode:415});return readBody(req);}
          const bytes=await readBytes(req,512*1024);
          try {
            const event=await adapter.hooks.decodeInput(bytes,{...adapterContext,contentType:String(req.headers['content-type'] || '')});
            if(!event || typeof event!=='object' || Array.isArray(event) || Object.getPrototypeOf(event)!==Object.prototype || Buffer.byteLength(JSON.stringify(event))>16384)throw new Error('Invalid event');
            return event;
          }
          catch{throw Object.assign(new Error('The display plugin could not read this input event'),{statusCode:422});}
        };
        const delivered = revision => {
          const status=deviceDiagnostics.get(id);
          if (status) {status.revision=revision;status.renderedAt=new Date().toISOString();}
        };
        const sendScene=async scene=>{
          const encoded=await encodeAdapterResult(adapter,'encodeScene',scene,adapterContext,{data:Buffer.from(JSON.stringify(scene)),contentType:'application/json; charset=utf-8'});
          delivered(scene.sceneId);
          res.writeHead(200,{'Content-Type':encoded.contentType,'Content-Length':encoded.data.length,'Cache-Control':'no-store','X-Scene-Id':scene.sceneId});res.end(encoded.data);
        };
        const rate=deviceRequests.get(id) || {at:Date.now(),count:0};
        if (Date.now()-rate.at>60000) {rate.at=Date.now();rate.count=0;}
        deviceRequests.set(id,rate);
        if (++rate.count>600) return jsonResponse(res,429,{error:{message:'Display request limit exceeded. Retry in a minute.'}});
        deviceDiagnostics.set(id,{...deviceDiagnostics.get(id),lastSeenAt:new Date().toISOString(),remoteAddress:clientAddress(req),operation:operation.startsWith('plugins/')?'data':operation});
        const applied=req.headers['x-castboard-applied'];
        const current=deviceDiagnostics.get(id);
        if (applied && applied===current.revision) {
          current.acknowledgedAt=new Date().toISOString();
          current.acknowledgedRevision=applied;
        }
        if (req.method==='POST' && operation==='ack') {
          if (!acceptsJson(req)) return jsonResponse(res,415,{ok:false});
          const {revision}=await readBody(req);
          const status=deviceDiagnostics.get(id);
          if (!revision || revision!==status.revision) return jsonResponse(res,409,{ok:false});
          status.acknowledgedAt=new Date().toISOString();
          status.acknowledgedRevision=revision;
          return jsonResponse(res,200,{ok:true});
        }
        if (req.method==='GET' && operation==='config') {
          let configuration={};
          if(adapter.hooks.configure){try{configuration=await adapter.hooks.configure(adapterContext);}catch{throw Object.assign(new Error('The display plugin could not prepare its settings'),{statusCode:502});}}
          if(!configuration || typeof configuration!=='object' || Array.isArray(configuration) || Buffer.byteLength(JSON.stringify(configuration))>16384)throw Object.assign(new Error('The display plugin returned invalid settings'),{statusCode:502});
          return jsonResponse(res,200,{protocol:'castboard-device/1',id,name:device.name,mode:device.mode,width:device.width,height:device.height,format:device.format,refreshMs:device.refreshMs,touch:device.touch,allowActions:device.allowActions,adapter:{id:adapter.id,version:adapter.version,options:adapterOptions(adapter,device),configuration}});
        }
        if (req.method==='GET' && operation==='bootstrap') return jsonResponse(res,200,devicePublicConfig(runtimeConfig,publicConfig,device));
        if (operation==='scene' && req.method==='GET' && device.mode==='native') return sendScene(await nativeScenes.scene(id,device));
        if(operation.startsWith('images/') && req.method==='GET' && device.mode==='native') {
          const index=operation.slice(7),sceneId=url.searchParams.get('sceneId');
          const image=nativeScenes.image(id,device,index,sceneId);
          const result=await requestNativeImage(runtimeConfig.embedded,{id,token:req.headers.authorization.slice(7),...image});
          authenticateDevice(runtimeConfig,id,req.headers.authorization);
          nativeScenes.image(id,runtimeConfig.devices[id],index,sceneId);
          res.writeHead(200,{'Content-Type':'application/octet-stream','Content-Length':result.buffer.length,'X-Frame-Id':result.frameId,'X-Frame-Width':image.width,'X-Frame-Height':image.height,'X-Frame-Format':'rgb565','Cache-Control':'no-store'});res.end(result.buffer);return;
        }
        if (operation==='events' && req.method==='POST' && device.mode==='native') {
          return sendScene(await nativeScenes.event(id,device,await input()));
        }
        if (device.mode==='frame' && ((operation==='frame' && req.method==='GET') || (operation==='touch' && req.method==='POST'))) {
          if (!runtimeConfig.embedded?.rendererUrl) return jsonResponse(res,503,{error:{message:'Image mode needs the optional frame renderer. Set it up before connecting this display.'}});
          let event;
          if (operation==='touch') {
            event=await input();
          }
          let frame;
          try {
            frame=await fetch(new URL('/render',runtimeConfig.embedded.rendererUrl),{method:'POST',headers:{'Content-Type':'application/json',Authorization:`Bearer ${runtimeConfig.embedded.rendererToken}`},body:JSON.stringify({id,token:req.headers.authorization.slice(7),width:device.width,height:device.height,format:adapter.hooks.encodeFrame?(adapter.sourceFormat || 'rgb565'):device.format,revision:configRevision(rawConfig),...(event?{event}: {})}),signal:AbortSignal.timeout(40000)});
          } catch { return jsonResponse(res,503,{error:{message:'The image renderer is unavailable. The display can keep its last frame and retry.'}}); }
          if (!frame.ok) {const error=await frame.json().catch(()=>({}));return jsonResponse(res,frame.status,{error:{message:error.error?.message || 'The image renderer could not update this display'}});}
          const length=Number(frame.headers.get('content-length'));
          if (!length || length>8*1024*1024) {await frame.body?.cancel();return jsonResponse(res,502,{error:{message:'Invalid frame size'}});}
          const buffer=Buffer.from(await frame.arrayBuffer());
          if (buffer.length!==length) return jsonResponse(res,502,{error:{message:'Incomplete frame'}});
          const frameId=frame.headers.get('x-frame-id');
          const etag=adapter.hooks.encodeFrame?configRevision({frameId,adapter:adapter.id,version:adapter.version,device}):frameId;
          res.setHeader('ETag',`"${etag}"`);
          res.setHeader('Cache-Control','private, no-cache');
          for(const field of ['id','width','height','format']) res.setHeader(`X-Frame-${field}`,frame.headers.get(`x-frame-${field}`)||'');
          res.setHeader('X-Frame-Format',device.format);
          if (!event && req.headers['if-none-match']===`"${etag}"`) {res.writeHead(304);res.end();return;}
          const encoded=await encodeAdapterResult(adapter,'encodeFrame',{data:buffer,format:frame.headers.get('x-frame-format'),width:device.width,height:device.height,frameId},adapterContext,{data:buffer,contentType:device.format==='jpeg'?'image/jpeg':'application/octet-stream'});
          delivered(frameId);
          res.writeHead(200,{'Content-Type':encoded.contentType,'Content-Length':encoded.data.length});res.end(encoded.data);return;
        }
        if (operation.startsWith('plugins/')) {
          const actionDisabled = operation.endsWith('/action') && (!device.allowActions || !device.touch);
          if (!deviceScope(runtimeConfig,device).plugins.has(pluginId) || actionDisabled) return jsonResponse(res,403,{error:{message:'This plugin operation is not assigned to this display'}});
          url.pathname=`/api/${operation}`;
        } else return jsonResponse(res,405,{error:{message:'Operation is unavailable in this display mode'}});
      }
      const deviceView=url.pathname.match(/^\/device-view\/([a-z][a-z0-9-]{0,63})$/);
      if (deviceView && req.method==='GET') {
        authenticateDevice(runtimeConfig,deviceView[1],req.headers.authorization);
        return await sendFile(res,path.join(PUBLIC_DIR,'index.html'));
      }
      if (req.method === 'GET' && url.pathname === '/api/health') {
        return jsonResponse(res, 200, { ok: true, plugins: plugins.map(plugin => plugin.id), timestamp: new Date().toISOString() });
      }
      if (req.method === 'GET' && url.pathname === '/api/admin/health') {
        if (!authorizeAdmin(req, runtimeConfig)) return jsonResponse(res, 403, {error:{code:'ADMIN_FORBIDDEN',message:'Diagnostics require admin access'}});
        return jsonResponse(res,200,{ok:true,screenRequests,clients:[...clients.values()],
          sources:[...reads.values()].map(({id,attempt,success,failure,pending})=>({id,attempt,success,failure,pending:Boolean(pending)}))});
      }
      if (url.pathname === '/api/client-status' && req.method === 'POST') {
        if (!acceptsJson(req)) return jsonResponse(res,415,{error:{code:'CONTENT_TYPE',message:'Status requires JSON'}});
        const body=await readBody(req);
        if(!Object.hasOwn(runtimeConfig.screens,body.screenId) || !Array.isArray(body.panels) || body.panels.length>100 || body.panels.some(panel => !panel || typeof panel !== 'object' || typeof panel.id !== 'string')) return jsonResponse(res,422,{error:{code:'INVALID_STATUS',message:'Invalid screen status'}});
        if (paired && !deviceScope(runtimeConfig,viewer).screens.has(body.screenId)) return jsonResponse(res,403,{ok:false});
        const remoteAddress=clientAddress(req);
        const key=`${remoteAddress}:${body.screenId}`;
        if(clients.size>=128&&!clients.has(key))clients.delete(clients.keys().next().value);
        clients.set(key,{screenId:body.screenId,remoteAddress,lastSeenAt:new Date().toISOString(),panels:body.panels.map(panel=>({id:String(panel.id).slice(0,80),state:['live','stale','unavailable','loading'].includes(panel.state)?panel.state:'loading'}))});
        return jsonResponse(res,200,{ok:true});
      }
      if (req.method === 'GET' && ['/api/config','/api/runtime-config'].includes(url.pathname)) return jsonResponse(res, 200, publicConfig);
      if (url.pathname === '/api/admin/configuration') {
        if (!authorizeAdmin(req, runtimeConfig)) return jsonResponse(res, 403, { error: { code: 'ADMIN_FORBIDDEN', message: 'Configuration requires admin access' } });
        const packages = await pluginLibrary({ pluginsDir: PLUGINS_DIR, config: runtimeConfig, configDir: context.configDir });
        if (req.method === 'GET') return jsonResponse(res, 200, { ok: true, revision: configRevision(rawConfig), ...configurationView(rawConfig, packages) });
        if (req.method !== 'PATCH') return jsonResponse(res, 405, { error: { message: 'Use GET or PATCH' } });
        if (!acceptsJson(req)) return jsonResponse(res, 415, { error: { message: 'Configuration changes require JSON' } });
        const body = await readBody(req);
        if (pluginSaveInProgress || adapterInstallInProgress || body.revision !== configRevision(rawConfig)) return jsonResponse(res, 409, { error: { code: 'REVISION_CONFLICT', message: 'Configuration changed. Read it again before saving.' } });
        pluginSaveInProgress = true;
        let staged, nextRaw, nextConfig, applied = false;
        try {
          if (body.dryRun !== undefined && typeof body.dryRun !== 'boolean') throw new Error('dryRun must be a boolean');
          nextRaw = patchConfiguration(rawConfig, body.operations);
          nextConfig = resolvePluginEdits(nextRaw);
          const nextAdapters = await discoverDisplayAdapters({ builtin: DISPLAY_ADAPTERS_DIR, config: nextConfig, configDir: context.configDir });
          validateAdapterDevices(nextConfig, nextAdapters);
          const nextTypes = await discoverScreenTypes({ screenTypesDir: SCREEN_TYPES_DIR, config: nextConfig, configDir: context.configDir });
          staged = await discoverPlugins({ pluginsDir: PLUGINS_DIR, config: nextConfig, context, reuse: plugins });
          await discoverCastProtocols({ protocolsDir: path.join(ROOT, 'cast-protocols'), config: nextConfig, context });
          const nextPublic = publicAppConfig(nextConfig, staged, nextTypes);
          const restartRequired = ['host', 'port'].some(key => nextConfig.server[key] !== runtimeConfig.server[key]);
          const result = { ok: true, valid: true, applied: false, revision: configRevision(rawConfig), changedPaths: body.operations.map(item => item.path), restartRequired };
          if (body.dryRun !== false) return jsonResponse(res, 200, result);
          const nextPath = writableConfigPath(configPath, path.dirname(configPath));
          await writeConfigAtomic(nextPath, nextRaw);
          const previous = plugins;
          plugins = staged; byId = pluginMap(plugins); reads.clear();
          rawConfig = nextRaw; runtimeConfig = nextConfig; configPath = nextPath;
          context.configDir = path.dirname(nextPath);
          screenTypes = nextTypes; screenTypesById = new Map(screenTypes.map(type => [type.id, type]));
          displayAdapters = nextAdapters;
          nativeScenes.dispose(); deviceDiagnostics.clear();
          publicConfig = nextPublic; applied = true;
          await disposePlugins(previous.filter(plugin => !plugins.includes(plugin)));
          return jsonResponse(res, 200, { ...result, applied: true, revision: configRevision(rawConfig) });
        } catch (error) {
          return jsonResponse(res, 422, { error: { code: 'INVALID_CONFIGURATION', message: safeConfigurationError(error, [rawConfig, runtimeConfig, nextRaw, nextConfig], packages) } });
        } finally {
          if (staged && !applied) await disposePlugins(staged.filter(plugin => !plugins.includes(plugin)));
          pluginSaveInProgress = false;
        }
      }
      if (url.pathname === '/api/admin/plugins') {
        if (!authorizeAdmin(req,runtimeConfig)) return jsonResponse(res,403,{error:{code:'ADMIN_FORBIDDEN',message:'Plugin management requires admin access'}});
        const packages=await pluginLibrary({pluginsDir:PLUGINS_DIR,config:runtimeConfig,configDir:context.configDir});
        const payload=()=>({ok:true,revision:configRevision(rawConfig),screens:Object.entries(runtimeConfig.screens).map(([id,screen])=>({id,title:screen.title||id,type:screen.type,panelCount:screen.panels.length})),packages,instances:pluginInstances(rawConfig,packages,plugins)});
        if(req.method==='GET')return jsonResponse(res,200,payload());
        if(req.method!=='POST')return jsonResponse(res,405,{error:{message:'Use GET or POST'}});
        if(!acceptsJson(req))return jsonResponse(res,415,{error:{message:'Plugin changes require JSON'}});
        const body=await readBody(req);
        if(pluginSaveInProgress || body.revision!==configRevision(rawConfig))return jsonResponse(res,409,{error:{code:'REVISION_CONFLICT',message:'Settings changed. Reload before saving.'}});
        pluginSaveInProgress=true;
        let staged;
        try {
          const nextRaw=changePluginConfig(rawConfig,packages,body);
          const nextConfig=resolvePluginEdits(nextRaw);
          for(const [id,settings] of Object.entries(nextConfig.plugins))validateSchema(settings,packages.find(pkg=>pkg.id===(settings.type||id))?.settingsSchema,`Plugin ${id} settings`);
          staged=await discoverPlugins({pluginsDir:PLUGINS_DIR,config:nextConfig,context,reuse:plugins});
          const nextPublic=publicAppConfig(nextConfig,staged,screenTypes);
          const nextPath=writableConfigPath(configPath,path.dirname(configPath));
          await writeConfigAtomic(nextPath,nextRaw);
          const previous=plugins;
          plugins=staged;byId=pluginMap(plugins);reads.clear();rawConfig=nextRaw;runtimeConfig=nextConfig;configPath=nextPath;context.configDir=path.dirname(nextPath);publicConfig=nextPublic;
          await disposePlugins(previous.filter(plugin=>!plugins.includes(plugin)));
          return jsonResponse(res,200,{...payload(),applied:true});
        }catch(error){
          if(staged)await disposePlugins(staged.filter(plugin=>!plugins.includes(plugin)));
          return jsonResponse(res,422,{error:{code:'INVALID_PLUGIN_SETTINGS',message:error.message}});
        }finally{pluginSaveInProgress=false;}
      }
      if (url.pathname === '/api/admin/delivery') {
        if (!authorizeAdmin(req, runtimeConfig)) return jsonResponse(res, 403, { error: { code: 'ADMIN_FORBIDDEN', message: 'Display setup requires admin access.' } });
        const payload = () => deliveryReport(runtimeConfig, rawConfig);
        if (req.method === 'GET') return jsonResponse(res, 200, payload());
        if (req.method !== 'POST') return jsonResponse(res, 405, { error: { message: 'Use GET or POST' } });
        if (!acceptsJson(req)) return jsonResponse(res, 415, { error: { message: 'Display changes require JSON.' } });
        const body = await readBody(req);
        if (pluginSaveInProgress || body.revision !== configRevision(rawConfig)) return jsonResponse(res, 409, { error: { code: 'REVISION_CONFLICT', message: 'Settings changed in another window. Refresh displays and try again.' } });
        if (body.action === 'send') {
          const item = deliveryTarget(runtimeConfig, body.screenId, body.index, body.targetScreenId);
          if (body.reset !== undefined && typeof body.reset !== 'boolean') return jsonResponse(res, 422, { error: { message: 'Choose Cast or Recast.' } });
          if (body.reset && item.protocol !== 'google-cast') return jsonResponse(res, 422, { error: { message: 'Recast is available for Google Cast displays.' } });
          if (body.reset) item.target = { ...item.target, resetBeforeCast: true };
          if (!item.url) return jsonResponse(res, 422, { error: { message: 'Set server.publicUrl to an address your display can reach before sending.' } });
          if (item.protocol === 'url') return jsonResponse(res, 422, { error: { message: 'Open the screen link in the browser on this display.' } });
          // A receiver may be shared by multiple screens; serialize sends to that receiver.
          const key = JSON.stringify([item.protocol, item.target.address || item.target.device || item.target.endpoint || item.target.name]);
          if (deliveriesInProgress.has(key)) return jsonResponse(res, 409, { error: { message: 'A screen is already being sent to this display. Wait a moment and try again.' } });
          deliveriesInProgress.add(key);
          try {
            const protocols = await discoverCastProtocols({ protocolsDir: path.join(ROOT, 'cast-protocols'), config: runtimeConfig, context });
            const protocol = protocols.find(entry => entry.id === item.protocol);
            if (!protocol) return jsonResponse(res, 422, { error: { message: 'This delivery method is disabled or missing. Check the server configuration.' } });
            await protocol.cast(item);
            return jsonResponse(res, 200, { ok: true, message: 'Dashboard sent. Check the display to confirm it opened.' });
          } catch (error) {
            // Adapter errors can include private URLs, headers or executable arguments.
            return jsonResponse(res, 502, { error: { code: 'DELIVERY_FAILED', message: error.code === 'ENOENT' ? 'The delivery tool is not installed. Check Server tools below, then try again.' : 'Could not send the screen. Check that the display is online and can reach this server, then try again.' } });
          } finally { deliveriesInProgress.delete(key); }
        }
        pluginSaveInProgress = true;
        try {
          const nextRaw = changeDelivery(rawConfig, body);
          const nextConfig = resolveRuntimeConfig(nextRaw, runtimeEnv);
          const nextPath = writableConfigPath(configPath, path.dirname(configPath));
          await writeConfigAtomic(nextPath, nextRaw);
          rawConfig = nextRaw; runtimeConfig = nextConfig; configPath = nextPath;
          context.configDir = path.dirname(nextPath);
          return jsonResponse(res, 200, { ...payload(), applied: true });
        } catch (error) {
          return jsonResponse(res, error.statusCode || 500, { error: { code: error.code || 'DELIVERY_SAVE_FAILED', message: error.statusCode ? error.message : 'Could not save the display settings. Check that the server configuration file is writable, then try again.' } });
        } finally { pluginSaveInProgress = false; }
      }
      if (url.pathname.startsWith('/api/admin/setup')) {
        if (!authorizeAdmin(req, runtimeConfig)) return jsonResponse(res, 403, { error: { code: 'ADMIN_FORBIDDEN', message: 'Setup access requires localhost or an authorized LAN token' } });
        if (req.method === 'GET' && url.pathname === '/api/admin/setup') return jsonResponse(res, 200, { ok: true, ...(await buildSetupReport({ config: runtimeConfig, configPath, plugins })) });
        if (req.method === 'POST' && url.pathname === '/api/admin/setup/test-plugin') {
          if (!acceptsJson(req)) return jsonResponse(res, 415, { error: { code: 'CONTENT_TYPE', message: 'Connection tests require application/json' } });
          const body = await readBody(req);
          return jsonResponse(res, 200, await testPluginConnection(plugins, String(body.pluginId || '')));
        }
        if (req.method === 'POST' && url.pathname === '/api/admin/setup/discover-cast') return jsonResponse(res, 200, await discoverCastDevices(runtimeConfig));
        return jsonResponse(res, 405, { error: { code: 'METHOD_NOT_ALLOWED', message: 'Unsupported setup operation' } });
      }
      if (url.pathname === '/api/admin/design') {
        if (!authorizeAdmin(req, runtimeConfig)) return jsonResponse(res, 403, { error: { code: 'ADMIN_FORBIDDEN', message: 'Admin access requires localhost or an authorized LAN token' } });
        if (req.method === 'GET') return jsonResponse(res, 200, { ok: true, ...adminPayload() });
        if (req.method !== 'PUT') return jsonResponse(res, 405, { error: { code: 'METHOD_NOT_ALLOWED', message: 'Use GET or PUT' } });
        if (!acceptsJson(req)) return jsonResponse(res, 415, { error: { code: 'CONTENT_TYPE', message: 'Admin saves require application/json' } });
        const body = await readBody(req);
        const currentRevision = configRevision(rawConfig);
        if (pluginSaveInProgress || body.revision !== currentRevision) return jsonResponse(res, 409, { error: { code: 'REVISION_CONFLICT', message: 'The configuration changed after this editor loaded. Reload before saving.' }, revision: currentRevision });
        pluginSaveInProgress=true;
        try {
          const nextRaw = mergeDesign(rawConfig, body.design);
          const nextConfig = resolveRuntimeConfig(nextRaw, runtimeEnv);
          const nextScreenTypes = await discoverScreenTypes({ screenTypesDir: SCREEN_TYPES_DIR, config: nextConfig, configDir: context.configDir });
          // Design saves must not recreate integration clients or their state.
          validatePanels(nextConfig, plugins);
          const nextPath = writableConfigPath(configPath, path.dirname(configPath));
          await writeConfigAtomic(nextPath, nextRaw);
          rawConfig = nextRaw;
          runtimeConfig = nextConfig;
          configPath = nextPath;
          context.configDir = path.dirname(nextPath);
          screenTypes = nextScreenTypes;
          screenTypesById = new Map(screenTypes.map(type => [type.id, type]));
          publicConfig = publicAppConfig(runtimeConfig, plugins, screenTypes);
          return jsonResponse(res, 200, { ok: true, ...adminPayload(), applied: true });
        } catch (error) {
          return jsonResponse(res, 422, { error: { code: 'INVALID_DESIGN', message: error.message } });
        }finally{pluginSaveInProgress=false;}
      }

      const apiMatch = url.pathname.match(/^\/api\/plugins\/([a-z][a-z0-9-]*)\/(data|action|stream)$/);
      if (apiMatch) {
        const [, id, operation] = apiMatch;
        if (!deviceMatch && paired && (!viewer || !deviceScope(runtimeConfig,viewer).plugins.has(id) ||
            (operation==='action' && (!viewer.touch || !viewer.allowActions)))) {
          return jsonResponse(res,403,{error:{message:'Not assigned to this display'}});
        }
        const grants = runtimeConfig.plugins[id]?.browserGrants;
        // A Connect grant covers private playlists and playback. Do not
        // inherit an open dashboard's public browser access for this source.
        if (runtimeConfig.plugins[id]?.provider === 'spotify-connect') {
          const display = deviceMatch ? runtimeConfig.devices[deviceMatch[1]] : viewer;
          const privateList = url.searchParams.get('playlists') === '1';
          const readOnly = !deviceMatch && grants && !grants.includes('action');
          if (!display || (privateList && (readOnly || !display.touch || !display.allowActions))) {
            return jsonResponse(res,403,{error:{message:'Pair a display with Spotify controls enabled'}});
          }
        }
        if (!deviceMatch && grants && !grants.includes(operation)) {
          return jsonResponse(res,403,{error:{message:'This operation is disabled on browser displays'}});
        }
        const plugin = byId.get(id);
        if (!plugin) return jsonResponse(res, 404, { error: { code: 'PLUGIN_NOT_FOUND', message: `Plugin not found: ${id}` } });
        try {
          if (operation === 'data' && req.method === 'GET' && plugin.getData) {
            return jsonResponse(res, 200, { ok: true, data: await context.read(id, { url, req }) });
          }
          if (operation === 'action' && req.method === 'POST' && plugin.action) {
            if (!acceptsJson(req)) return jsonResponse(res, 415, { error: { code: 'CONTENT_TYPE', message: 'Plugin actions require application/json' } });
            const body = await readBody(req);
            const result = await runAction(id,body,{url,req});
            return jsonResponse(res, 200, { ok: true, data: result });
          }
          if (operation === 'stream' && req.method === 'GET' && plugin.stream) return await plugin.stream(req, res, { url });
        } catch (error) {
          if (error.statusCode) throw error;
          context.logger.error(`[${req.method}] ${url.pathname}:`, error.message);
          if (res.headersSent) return res.destroy(error);
          // Only the local maker demo explains file errors on screen. Never
          // forward provider messages, paths or fragments of malformed input.
          const explain = options.makerFileHints && id === 'readings' && operation === 'data' &&
            runtimeConfig.plugins[id]?.provider === 'file-json' && authorizeAdmin(req, runtimeConfig) &&
            ['SOURCE_FILE_UNAVAILABLE', 'INVALID_SOURCE_JSON'].includes(error.code);
          return jsonResponse(res, 502, {error:{
            code:explain ? error.code : 'PROVIDER_ERROR', message:`${plugin.name} provider is unavailable`
          }});
        }
        return jsonResponse(res, 405, { error: { code: 'METHOD_NOT_ALLOWED', message: 'Operation is not supported by this plugin' } });
      }

      const assetMatch = url.pathname.match(/^\/(plugins|screen-types)\/([a-z][a-z0-9-]*)\/assets\/(.+)$/);
      if (req.method === 'GET' && assetMatch) {
        const extension = assetMatch[1] === 'plugins' ? byId.get(assetMatch[2]) : screenTypesById.get(assetMatch[2]);
        let file;
        try { file = extension && await publicAsset(extension, decodeURIComponent(assetMatch[3])); } catch {}
        if (!file) return jsonResponse(res, 404, { error: { code: 'ASSET_NOT_FOUND', message: 'Extension asset not found' } });
        return await sendFile(res, file, true);
      }

      const widgetMatch = url.pathname.match(/^\/plugins\/([a-z][a-z0-9-]*)\/widget\.js$/);
      if (req.method === 'GET' && widgetMatch) {
        const plugin = byId.get(widgetMatch[1]);
        if (!plugin || !plugin.hasWidget) return jsonResponse(res, 404, { error: { code: 'PLUGIN_NOT_FOUND', message: 'Plugin widget not found' } });
        return await sendFile(res, path.join(plugin.directory, 'widget.js'), true);
      }

      const screenTypeMatch = url.pathname.match(/^\/screen-types\/([a-z][a-z0-9-]*)\/renderer\.js$/);
      if (req.method === 'GET' && screenTypeMatch) {
        const screenType = screenTypesById.get(screenTypeMatch[1]);
        if (!screenType) return jsonResponse(res, 404, { error: { code: 'SCREEN_TYPE_NOT_FOUND', message: 'Screen type not found' } });
        return await sendFile(res, path.join(screenType.directory, 'renderer.js'), true);
      }

      if (req.method === 'GET' && url.pathname === '/appearance-model.js') return await sendFile(res, path.join(PUBLIC_DIR, 'appearance-model.js'));
      if (req.method === 'GET' && url.pathname === '/admin-preview' && runtimeConfig.admin?.enabled !== false) return await sendFile(res, path.join(PUBLIC_DIR, 'index.html'));
      if (req.method === 'GET' && url.pathname === '/draft-model.js' && runtimeConfig.admin?.enabled !== false) return await sendFile(res, path.join(PUBLIC_DIR, 'draft-model.js'));
      if (req.method === 'GET' && url.pathname === '/record-list-field.js' && runtimeConfig.admin?.enabled !== false) return await sendFile(res, path.join(PUBLIC_DIR, 'record-list-field.js'));
      if (req.method === 'GET' && url.pathname === '/screen-path.js' && runtimeConfig.admin?.enabled !== false) return await sendFile(res, path.join(ROOT, 'src/core/screen-path.js'));
      if (req.method === 'GET' && url.pathname === '/studio-model.js' && runtimeConfig.admin?.enabled !== false) return await sendFile(res, path.join(PUBLIC_DIR, 'studio-model.js'));
      if (req.method === 'GET' && url.pathname === '/display-guide.js' && runtimeConfig.admin?.enabled !== false) return await sendFile(res, path.join(PUBLIC_DIR, 'display-guide.js'));
      if (req.method === 'GET' && url.pathname === '/admin' && runtimeConfig.admin?.enabled !== false) return await sendFile(res, path.join(PUBLIC_DIR, 'admin.html'));
      if (req.method === 'GET' && /^\/admin\.(js|css)$/.test(url.pathname) && runtimeConfig.admin?.enabled !== false) return await sendFile(res, path.join(PUBLIC_DIR, url.pathname.slice(1)), false);
      if(req.method==='GET'&&url.pathname==='/admin/plugins'&&runtimeConfig.admin?.enabled!==false)return await sendFile(res,path.join(PUBLIC_DIR,'plugins.html'));
      if(req.method==='GET'&&url.pathname==='/admin/devices'&&runtimeConfig.admin?.enabled!==false)return await sendFile(res,path.join(PUBLIC_DIR,'devices.html'));
      if(req.method==='GET'&&/^\/devices\.(js|css)$/.test(url.pathname)&&runtimeConfig.admin?.enabled!==false)return await sendFile(res,path.join(PUBLIC_DIR,url.pathname.slice(1)));
      if(req.method==='GET'&&url.pathname==='/connection-model.js'&&runtimeConfig.admin?.enabled!==false)return await sendFile(res,path.join(PUBLIC_DIR,'connection-model.js'));
      if(req.method==='GET'&&/^\/plugin-admin\.(js|css)$/.test(url.pathname)&&runtimeConfig.admin?.enabled!==false)return await sendFile(res,path.join(PUBLIC_DIR,url.pathname.slice(1)));
      if (req.method === 'GET' && url.pathname === '/setup' && runtimeConfig.admin?.enabled !== false) return await sendFile(res, path.join(PUBLIC_DIR, 'setup.html'));
      if (req.method === 'GET' && /^\/setup\.(js|css)$/.test(url.pathname) && runtimeConfig.admin?.enabled !== false) return await sendFile(res, path.join(PUBLIC_DIR, url.pathname.slice(1)), false);
      const screenPaths = new Set(Object.values(publicConfig.screens).map(screen => screen.path));
      if (req.method === 'GET' && (url.pathname === '/' || screenPaths.has(url.pathname))) {
        const screen = Object.entries(publicConfig.screens).find(([,screen])=>screen.path===url.pathname)?.[0] || publicConfig.defaultScreen;
        if (paired && !viewer) return await sendFile(res,path.join(PUBLIC_DIR,'pair.html'));
        if (paired && !deviceScope(runtimeConfig,viewer).screens.has(screen)) {
          res.writeHead(302,{Location:runtimeConfig.screens[viewer.screenId].path});return res.end();
        }
        const entry=screenRequests[screen] ||= {count:0}; entry.count += 1; entry.lastRequestAt=new Date().toISOString(); entry.remoteAddress=clientAddress(req);
        return await sendFile(res, path.join(PUBLIC_DIR, 'index.html'));
      }
      if (req.method === 'GET' && /^\/(app|widget-kit|reading-time|text-widget|interaction-model|interaction-runtime)\.js$/.test(url.pathname)) return await sendFile(res, path.join(PUBLIC_DIR, url.pathname.slice(1)), true);
      if (req.method === 'GET' && url.pathname === '/schema-fields.js') return await sendFile(res, path.join(PUBLIC_DIR, 'schema-fields.js'), true);
      if (req.method === 'GET' && url.pathname === '/styles.css') return await sendFile(res, path.join(PUBLIC_DIR, 'styles.css'), true);
      if (req.method === 'GET' && url.pathname === '/assets/castboard-logo.png') return await sendFile(res, path.join(PUBLIC_DIR, 'assets', 'castboard-logo.png'), true);
      if (req.method === 'GET' && url.pathname === '/assets/castboard-logo.svg') return await sendFile(res, path.join(PUBLIC_DIR, 'assets', 'castboard-logo.svg'), true);
      // Trusted extension handlers cannot intercept core administration/code.
      if (!paired) for (const plugin of plugins) if (plugin.handleRequest && await plugin.handleRequest(req, res, { url })) return;
      return jsonResponse(res, 404, { error: { code: 'NOT_FOUND', message: 'Route not found' } });
    } catch (error) {
      context.logger.error(`[${req.method}] ${url?.pathname || req.url || '/'}:`, error.message);
      const status = error.statusCode || 502;
      if (!res.headersSent) jsonResponse(res, status, { error: { code: error.code || 'PROVIDER_ERROR', message: error.statusCode ? error.message : 'The request could not be completed' } });
      else res.destroy(error);
    }
  });

  server.once('close', () => { void dispose(); });
  return {
    server,
    get config() { return runtimeConfig; },
    get rawConfig() { return rawConfig; },
    get configPath() { return configPath; },
    get plugins() { return plugins; },
    dispose,
    get screenTypes() { return screenTypes; },
    get publicConfig() { return publicConfig; },
  };
}

export async function start(options = {}) {
  const app = await createApp(options);
  const { host = '0.0.0.0', port = 8787 } = app.config.server;
  await new Promise((resolve, reject) => {
    app.server.once('error', reject);
    app.server.listen(port, host, resolve);
  });
  console.log(`Castboard is running at http://localhost:${port}`);
  for (const [id, screen] of Object.entries(app.config.screens)) console.log(`${id}: http://localhost:${port}${screen.path}`);
  console.log(`Screen types: ${app.screenTypes.map(type => type.id).join(', ')}`);
  console.log(`Loaded plugins: ${app.plugins.map(plugin => plugin.id).join(', ')}`);
  return app;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  start().then(app => {
    const shutdown = () => { app.server.close(); app.server.closeAllConnections(); void app.dispose(); };
    process.once('SIGTERM', shutdown); process.once('SIGINT', shutdown);
  }).catch(error => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
