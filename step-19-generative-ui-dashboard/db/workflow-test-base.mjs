// Minimal base for running the actual Workflow class against an isolated Neon branch.
export class WorkflowEntrypoint {
  constructor(env) { this.env = env; }
}

export const tracing = {
  getActiveSpan: () => undefined,
  enterSpan: (_name, callback) => callback({
    setAttribute() {}, setAttributes() {}, setStatus() {}, addLink() {},
  }),
};
