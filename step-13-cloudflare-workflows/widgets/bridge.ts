import { App } from '@modelcontextprotocol/ext-apps';

export const app = new App({ name: 'Stockroom sales widget', version: '1.0.0' }, {}, { autoResize: true });

export function connect(onResult: (value: unknown, error?: string) => void): void {
  app.ontoolresult = (result) => {
    if (result.isError) {
      const message = result.content?.find((item) => item.type === 'text');
      onResult(null, message?.type === 'text' ? message.text : 'The request failed. Try again.');
    } else {
      onResult(result.structuredContent ?? null);
    }
  };
  app.onhostcontextchanged = (context) => {
    document.documentElement.dataset.theme = context.theme ?? 'light';
  };
  app.connect().then(() => {
    document.documentElement.dataset.theme = app.getHostContext()?.theme ?? 'light';
  }).catch(() => onResult(null, 'Could not connect this widget to the chat host.'));
}

export function errorText(error: unknown): string {
  return error instanceof Error ? error.message : 'The request failed. Try again.';
}
