import {Window} from 'happy-dom';
import * as symbols from 'happy-dom/lib/PropertySymbol.js';

// Documents use DOM parsing/serialization only. Workers has no VM context;
// retain Happy DOM's node implementation while forbidding script execution.
export class NativeDocumentWindow extends Window {
  [symbols.setupVMContext](): void {
    Object.assign(this,{Array,ArrayBuffer,Boolean,DataView,Date,Error,EvalError,Float32Array,Float64Array,Int16Array,Int32Array,Int8Array,Intl,JSON,Map,Math,Number,Object,Promise,RangeError,ReferenceError,RegExp,Reflect,Set,String,Symbol,SyntaxError,TypeError,URIError,Uint16Array,Uint32Array,Uint8Array,Uint8ClampedArray,WeakMap,WeakSet,decodeURI,decodeURIComponent,encodeURI,encodeURIComponent,isFinite,isNaN,parseFloat,parseInt});
  }
  [symbols.evaluateScript](): never {throw new Error('Script evaluation is disabled for server documents');}
  eval = (_code: string): never => {throw new Error('Script evaluation is disabled for server documents');};
}

export function documentWindow(native: boolean): Window {
  const Constructor=native?NativeDocumentWindow:Window;
  return new Constructor({settings:{enableJavaScriptEvaluation:false,disableJavaScriptEvaluation:true,disableJavaScriptFileLoading:true,disableCSSFileLoading:true,disableIframePageLoading:true,disableComputedStyleRendering:true}});
}
