/** Renderer implementation stays independent of the public HTTP/response barrel. */
import { answerText } from '@auwla/data/internal';
import { stringTier, type ServerNode } from './view';
import { escapeJsonForScriptTag } from './json-script';
import { RenderSession, type RenderSettlement } from './session';
import type { ServerHeadTag } from '@auwla/runtime/server';
import type { RenderOptions, RenderPayload, RenderResult } from './index';
import type { ServerComponent } from './root-id';

const ROOT_ID_ESCAPE = /[&"<>]/;
const PLAIN_JSON_STRING = /^[\w:./-]+$/;

function jsonString(value: string): string {
  return PLAIN_JSON_STRING.test(value) ? `"${value}"` : JSON.stringify(value);
}

/** `JSON.stringify(payload)`, with each answer whose text is known (`answerText`) written directly. */
function payloadJson(payload: RenderPayload): string {
  const { state } = payload;
  if (state === undefined || state.sources.length === 0) return JSON.stringify(payload);
  const { sources } = state;
  let sourcesJson = '';
  for (let i = 0; i < sources.length; i++) {
    if (i > 0) sourcesJson += ',';
    const source = sources[i]!;
    const { snapshot } = source;
    if (snapshot.status === 'success') {
      const text = answerText(snapshot);
      if (text !== undefined) {
        const streamed = snapshot.streamed === undefined ? '' : `,"streamed":${snapshot.streamed ? 'true' : 'false'}`;
        sourcesJson += `{"sourceId":${jsonString(source.sourceId)},"contractId":${jsonString(source.contractId)},"requestFingerprint":${jsonString(source.requestFingerprint)},"snapshot":{"status":"success","data":${text},"revalidate":${snapshot.revalidate ? 'true' : 'false'}${streamed}}}`;
        continue;
      }
    }
    sourcesJson += JSON.stringify(source);
  }
  const stateJson = state.form === undefined
    ? `{"formatVersion":${state.formatVersion},"sources":[${sourcesJson}]}`
    : `{"formatVersion":${state.formatVersion},"sources":[${sourcesJson}],"form":${JSON.stringify(state.form)}}`;
  let out = `{"version":${payload.version}`;
  if (payload.streaming !== undefined) out += `,"streaming":${payload.streaming ? 'true' : 'false'}`;
  out += `,"state":${stateJson}`;
  if (payload.routed !== undefined) out += `,"routed":${JSON.stringify(payload.routed)}`;
  return out + '}';
}

export function createPayloadScriptTag(rootId:string,payload:RenderPayload):string {
  const safeJson=escapeJsonForScriptTag(payloadJson(payload));
  const safeRootId=ROOT_ID_ESCAPE.test(rootId)
    ?rootId.replace(/&/g,'&amp;').replace(/"/g,'&quot;').replace(/</g,'&lt;').replace(/>/g,'&gt;')
    :rootId;
  return `<script type="application/aw+json" data-aw-root="${safeRootId}">${safeJson}</script>`;
}
function serializeString(session:RenderSession,root:Node):string {
  return session.wrap(session.serialize(root as unknown as ServerNode));
}
/** A page given whole is written as text, unless the caller says otherwise (`RenderOptions.text`). */
export function asText(options:RenderOptions):RenderOptions {
  return options.text===undefined?{...options,text:true}:options;
}
/** Prepare routes, settle request data, and return request-isolated HTML and payload. */
export async function render(component:ServerComponent,options:RenderOptions={}):Promise<RenderResult> {
  return RenderSession.execute(component,asText(options),stringTier(),async session=>{
    await session.prepare();const root=session.mount();await session.settle();
    const html=serializeString(session,root), payload=session.payload();
    return {html,payload,scriptTag:session.carriesPayload?createPayloadScriptTag(session.rootId,payload):'',settlement:session.settlement,routeComponents:session.routeComponents(),head:session.pageHead(),
      ...(session.status===undefined?{}:{status:session.status})};
  });
}
/** A page rendered whole for a document, or as far as it came. */
export interface DocumentRender {
  /** Route components the page shows that a browser loads with their route (`RenderSession.routeComponents`). */
  routeComponents: readonly string[];
  /** The status a `$routed` asked for by returning an error response. */
  status: number | undefined;
  head: readonly ServerHeadTag[];
  /** The application's HTML and what its browser program needs, unless the render failed. */
  html: string;
  settlement: RenderSettlement | undefined;
  /** Why it failed after its route was prepared: the document is still sent, with status 500. */
  failure: { readonly error: unknown } | undefined;
}

/**
 * Renders a page that is sent once it is complete, as a text: nothing reads it before then, and two
 * streams, one inside the other, cost as much as a small page's render. Throws what stops a page
 * before its route is prepared (a redirect, a gate), which decides the whole answer.
 */
export async function renderForDocument(component:ServerComponent,options:RenderOptions):Promise<DocumentRender> {
  const page:DocumentRender={routeComponents:[],status:undefined,head:[],html:'',settlement:undefined,failure:undefined};
  let prepared=false;
  try {
    await RenderSession.execute(component,asText(options),stringTier(),async session=>{
      await session.prepare();
      page.status=session.status;
      page.routeComponents=session.routeComponents();
      prepared=true;
      const root=session.mount();
      try {
        await session.settle();
      } catch (error) {
        // What a failure while the data loads leaves for the document.
        page.head=session.pageHead();
        throw error;
      }
      // A title made of that data goes in the page too.
      page.head=session.pageHead();
      const html=serializeString(session,root);
      page.html=session.carriesPayload&&(options.markers===true||session.initialBindings)
        ?html+createPayloadScriptTag(session.rootId,session.payload())
        :html;
      page.settlement=session.settlement;
    });
  } catch(error) {
    if(!prepared) throw error;
    page.failure={error};
  }
  return page;
}
/** Synchronous shell only; routed preparation and request settlement need render(). */
export function renderToString(component:ServerComponent,options:Omit<RenderOptions,'mode'|'timeout'|'deadline'|'signal'>={}):string {
  return RenderSession.execute(component,options,stringTier(true),session=>{
    if(session.initialDelivery&&session.initialDelivery.html===undefined)throw new Error('auwla: request-only HTML requires asynchronous rendering');
    return serializeString(session,session.mount());
  });
}
