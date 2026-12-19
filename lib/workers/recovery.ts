// The application has exactly one SQLite Durable Object writer. Recover its
// D1 journal on activation and after an uncertain operation, not before each
// unrelated read. Every write still commits under the canonical epoch guard.
export class NativeRecovery {
  private generation=0;
  private recovered=-1;
  invalidate(){this.generation++;}
  async ensure(recover:()=>Promise<unknown>){
    if(this.recovered===this.generation)return;
    const version=this.generation;
    await recover();
    this.recovered=version;
  }
}
