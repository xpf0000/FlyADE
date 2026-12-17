import http from 'node:http';
import https from 'node:https';
import { HttpsProxyAgent } from 'https-proxy-agent';
import { SocksProxyAgent } from 'socks-proxy-agent';

const hop = ['connection','keep-alive','proxy-authenticate','proxy-authorization','proxy-connection',
  'te','trailer','transfer-encoding','upgrade','content-length'];
const privateHeaders = ['host','authorization','cookie','cookie2','set-cookie','set-cookie2',
  'chatgpt-account-id','openai-organization','openai-project','x-openai-actor-authorization',
  'x-api-key','api-key','x-auth-token','forwarded','origin','referer'];

// Node supplies lowercase keys. Never let Connection nominate credentials
// added later by the router. Do not forward local or upstream cookies.
export function endToEnd(headers, upgrade = false) {
  const skip = new Set([...hop, ...privateHeaders,
    ...(headers.connection || '').toLowerCase().split(',').map(key => key.trim())]);
  const result = Object.create(null);
  for (const [key,value] of Object.entries(headers)) {
    if (skip.has(key) || /^x-forwarded-|^proxy-|^x-flyade-/.test(key)) continue;
    if (!upgrade && key.startsWith('sec-websocket-')) continue;
    result[key] = value;
  }
  if (upgrade) {
    result.connection = 'Upgrade';
    result.upgrade = 'websocket';
  }
  return result;
}

// Resolve the OS proxy per URL (including PAC). No automatic redirects,
// cookie jar, response decompression or retries of partially sent requests.
export function providerTransport(resolveProxy = async () => 'DIRECT') {
  const agents = new Map();
  async function proxyAgent(url) {
    if (url.hostname === '127.0.0.1') return;
    const route = (await resolveProxy(url.href)).split(';')[0].trim();
    if (route === 'DIRECT') return;
    if (agents.has(route)) return agents.get(route);
    const [kind, host] = route.split(/\s+/);
    const scheme = { PROXY:'http', HTTPS:'https', SOCKS:'socks4a', SOCKS4:'socks4a', SOCKS5:'socks5h' }[kind];
    if (!scheme || !host) throw Object.assign(Error(), {code:'ERR_PROXY_UNSUPPORTED'});
    const Agent = scheme.startsWith('socks') ? SocksProxyAgent : HttpsProxyAgent;
    const agent = new Agent(scheme + '://' + host, {keepAlive:true});
    agents.set(route,agent);
    return agent;
  }
  return async (endpoint, {method, headers, signal, body, upgrade}) => {
    const url = new URL(endpoint);
    const agent = await proxyAgent(url);
    signal.throwIfAborted();
    return new Promise((resolve,reject) => {
      const client = url.protocol === 'https:' ? https : http;
      const outgoing = client.request(url,{method,headers,signal,agent});
      const timer = setTimeout(() => outgoing.destroy(Object.assign(Error(),{code:'ETIMEDOUT'})), 120000);
      const clear = () => clearTimeout(timer);
      outgoing.once('close',clear);
      outgoing.once('error',error => { clear(); reject(error); });
      outgoing.once('response', response => {
        clear();
        resolve({status:response.statusCode,headers:response.headers,body:response});
      });
      if (upgrade) outgoing.once('upgrade',(response,socket,head) => {
        clear();
        resolve({status:response.statusCode,headers:response.headers,socket,head});
      });
      if (body?.pipe) body.pipe(outgoing);
      else outgoing.end(body);
    });
  };
}
