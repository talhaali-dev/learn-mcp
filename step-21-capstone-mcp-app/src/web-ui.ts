export function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (character) => ({
    '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;',
  })[character] ?? character);
}

const css = `
:root{font:15px/1.5 system-ui,sans-serif;color-scheme:light dark;--canvas:#f4f5f7;--surface:#fff;--text:#17191d;--muted:#555c67;--line:#dce0e5;--accent:#1e5447;--on-accent:white;--error:#a01d22;--error-bg:#fff1f2;--success:#18624f;--success-bg:#e9f8f1}
@media(prefers-color-scheme:dark){:root{--canvas:#16181c;--surface:#1e2126;--text:#f3f4f6;--muted:#afb5bf;--line:#414752;--accent:#a7e0c3;--on-accent:#123027;--error:#ffc3c4;--error-bg:#412327;--success:#acf1d2;--success-bg:#1a352d}}
*{box-sizing:border-box}body{margin:0;background:var(--canvas);color:var(--text)}
.shell{max-width:980px;margin:auto;padding:32px 20px 48px}.shell.narrow{max-width:470px;padding-top:clamp(28px,10vh,100px)}
.brand{display:flex;align-items:center;gap:10px;font-weight:650;letter-spacing:-.02em;margin-bottom:24px}.mark{width:26px;height:26px;border-radius:7px;background:var(--accent);display:grid;place-items:center;color:var(--on-accent);font-size:13px}
.card{background:var(--surface);border:1px solid var(--line);border-radius:14px;padding:clamp(16px,4vw,26px);min-width:0;box-shadow:0 2px 4px #0000000d}
h1,h2,p{margin:0}h1{font-size:clamp(24px,5vw,35px);letter-spacing:-.035em;line-height:1.2}.narrow h1{font-size:26px}h2{font-size:19px;letter-spacing:-.025em}.intro{color:var(--muted);margin:7px 0 20px}.stack,form{display:grid;gap:14px;min-width:0}label{display:grid;gap:6px;font-size:14px;font-weight:600}
input,select,button,.button{font:inherit;min-height:42px;border-radius:8px;border:1px solid var(--line);background:var(--surface);color:var(--text);padding:8px 11px;min-width:0}
button,.button{display:inline-flex;align-items:center;justify-content:center;text-decoration:none;font-weight:650;cursor:pointer}button.primary,.button.primary{background:var(--accent);border-color:var(--accent);color:var(--on-accent)}button:disabled{opacity:.55;cursor:wait}
button:hover:not(:disabled),.button:hover{box-shadow:0 0 0 1px var(--accent)}:focus-visible{outline:2px solid var(--accent);outline-offset:3px}.switch{margin-top:16px;text-align:center;color:var(--muted)}a{color:var(--accent);text-underline-offset:3px}
.notice{margin:0 0 14px;padding:10px 12px;border:1px solid var(--line);border-radius:8px;overflow-wrap:anywhere;background:var(--canvas)}.notice[data-state=error]{background:var(--error-bg);color:var(--error)}.notice[data-state=success]{background:var(--success-bg);color:var(--success)}.notice[hidden]{display:none}
.group{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,215px),1fr));gap:12px;margin:16px 0}.plan{display:grid;gap:12px;align-content:start}.plan[data-current=true]{border-color:var(--accent)}.plan p,.muted,small{color:var(--muted)}.tag{width:max-content;padding:2px 7px;border-radius:6px;border:1px solid var(--line);font-size:12px;font-weight:650}.usage{margin-top:12px}.usage progress{width:100%;height:12px;accent-color:var(--accent)}dl{margin:0;display:grid;gap:8px}dt{color:var(--muted);font-size:13px}dd{margin:0;overflow-wrap:anywhere}.visually-hidden{position:absolute;width:1px;height:1px;padding:0;overflow:hidden;clip-path:inset(50%);white-space:nowrap}
.portal-actions,.portal-row{display:flex;flex-wrap:wrap;align-items:center;gap:10px}
.portal-metrics{grid-template-columns:repeat(auto-fit,minmax(min(100%,145px),1fr))}
.portal-metric{padding:14px 16px}.portal-metric dd{font-size:24px;font-weight:650;font-variant-numeric:tabular-nums}
.portal-list{list-style:none;margin:0;padding:0}.portal-row{padding:12px 0;border-bottom:1px solid var(--line);overflow-wrap:anywhere}
.portal-row>div,.portal-row>label{flex:1 1 220px}.portal-row details{min-width:0}.portal-row summary{cursor:pointer;color:var(--accent)}
.portal-row details form{margin-top:8px}.portal-row input{width:100%}h3{font-size:15px;margin:0}
`;

export function page(options: {
  title:string; description:string; body:string; wide?:boolean; status?:number; referrerPolicy?:'same-origin';
}) {
  return new Response(`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapeHtml(options.title)} · Stockroom Inventory</title><style>${css}</style></head><body><main class="shell${options.wide ? '' : ' narrow'}"><div class="brand"><span class="mark" aria-hidden="true">S</span>Stockroom Inventory</div><section class="${options.wide ? '' : 'card'}"><h1>${escapeHtml(options.title)}</h1><p class="intro">${escapeHtml(options.description)}</p><p id="status" class="notice" role="status" aria-live="polite" hidden></p>${options.body}</section></main><script type="module" src="/auth-ui.js"></script></body></html>`, {
    status:options.status ?? 200,
    headers:{
      'content-type':'text/html; charset=utf-8',
      'cache-control':'no-store',
      'content-security-policy':"default-src 'none'; script-src 'self'; connect-src 'self'; style-src 'unsafe-inline'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'",
      'x-content-type-options':'nosniff',
      'referrer-policy':options.referrerPolicy ?? 'no-referrer',
    },
  });
}
