// Repeated refreshes for one resource share the pending read. A different
// resource starts immediately; completion of the old read cannot clear it.
export function singleFlight<T>() {
  let current: {key:string;promise:Promise<T>} | undefined;
  return (key:string,load:()=>Promise<T>):Promise<T> => {
    if(current?.key===key)return current.promise;
    const request={key,promise:Promise.resolve().then(load)};
    current=request;
    request.promise.finally(()=>{if(current===request)current=undefined;}).catch(()=>undefined);
    return request.promise;
  };
}
