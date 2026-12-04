import { isAPIError } from 'better-auth/api';
import { z } from 'zod';
import { ORG_CLAIM, type createAuth } from './auth';
import { forTenant } from './db';
import { kpis } from './purchasing';
import { isAdmin, resolveTenant } from './tenant';
import { escapeHtml as escape, page as webPage } from './web-ui';

type Auth = ReturnType<typeof createAuth>;
const identifier = z.string().regex(/^[\w-]{1,128}$/);
const companyName = z.string().trim().min(2).max(100);
const email = z.email().max(254);
const currency = new Intl.NumberFormat('en-US', { style:'currency', currency:'USD' });
const number = new Intl.NumberFormat('en-US');
const messages: Record<string,string> = {
  invited:'Invitation created. Share its link with your staff member.',
  removed:'Staff access removed.',
  joined:'You joined the company.',
  created:'Company created.',
};

function page(options: Parameters<typeof webPage>[0]) {
  // Native form posts need an Origin header for the portal's same-origin check.
  return webPage({ ...options,referrerPolicy:'same-origin' });
}

function redirect(request: Request, path: string) {
  return new Response(null, { status:303, headers:{
    location:new URL(path,request.url).href, 'cache-control':'no-store',
  } });
}

const signOut = '<form data-auth="sign-out"><button type="submit">Sign out</button></form>';
const field = (name: string, value: string) => `<input type="hidden" name="${name}" value="${escape(value)}">`;

function actionForm(action: string, content: string, orgId?: string) {
  return `<form method="post" action="/portal/action">
    ${field('action',action)}${orgId ? field('company',orgId) : ''}${content}</form>`;
}

function problem(title: string, description: string, status: number) {
  return page({ title,description,status,body:'<a class="button" href="/">Back to dashboard</a>' });
}

async function currentCompany(request: Request, auth: Auth, env: Env) {
  const session = await auth.api.getSession({ headers:request.headers });
  if (!session) return null;
  const active = session.session.activeOrganizationId;
  const actor = await resolveTenant(env,{ [ORG_CLAIM]:active,sub:session.user.id });
  return { session,actor };
}

async function staffPanel(request: Request, auth: Auth, orgId: string, userId: string) {
  const [team,invitations] = await Promise.all([
    auth.api.listMembers({ headers:request.headers,query:{ organizationId:orgId,limit:100 } }),
    auth.api.listInvitations({ headers:request.headers,query:{ organizationId:orgId } }),
  ]);
  const teamRows = team.members.map(({ id,role,user }) => `<li class="portal-row">
    <div><strong>${escape(user.name || user.email)}${user.id === userId ? ' (you)' : ''}</strong>
      <p class="muted">${escape(user.email)}</p></div>
    <span class="tag">${role === 'member' ? 'Staff' : 'Manager'}</span>
    ${role === 'member' && user.id !== userId ? `<details><summary>Remove</summary>
      ${actionForm('remove',`<p>Remove access for ${escape(user.name || user.email)}?</p>${field('member',id)}
        <button type="submit">Remove access</button>`,orgId)}</details>` : ''}
    </li>`).join('');
  const pending = invitations.filter((invitation) => invitation.status === 'pending'
    && new Date(invitation.expiresAt).getTime() > Date.now());
  const pendingRows = pending.map(({ id,email: address }) => {
    const link = new URL('/invite',request.url);
    link.searchParams.set('id',id);
    return `<li class="portal-row"><label>Invite link for ${escape(address)}
      <input type="text" readonly value="${escape(link.href)}"></label></li>`;
  }).join('');

  return `<section class="card stack"><h2>Staff</h2><ul class="portal-list">${teamRows}</ul>
    ${actionForm('invite','<label>Staff email<input name="email" type="email" required maxlength="254" autocomplete="off"></label><div><button type="submit" class="primary">Create invite link</button></div>',orgId)}
    ${pendingRows ? `<div class="stack"><h3>Pending invitations</h3><ul class="portal-list">${pendingRows}</ul></div>` : ''}
    </section>`;
}

export async function portalPage(request: Request, auth: Auth, env: Env) {
  const current = await currentCompany(request,auth,env);
  if (!current) return page({
    title:'Stockroom Inventory', description:'View company inventory, purchase orders, and staff access.',
    body:'<div class="portal-actions"><a class="button primary" href="/sign-in">Sign in</a><a class="button" href="/sign-up">Create account</a></div>',
  });
  const { session,actor } = current;
  const companies = await auth.api.listOrganizations({ headers:request.headers });
  const company = companies.find(({ id }) => id === actor?.orgId);
  const selector = companies.length && (!company || companies.length > 1)
    ? actionForm('select',`<label>Company<select name="selection" required>${companies.map(({ id,name }) =>
        `<option value="${escape(id)}"${id === company?.id ? ' selected' : ''}>${escape(name)}</option>`).join('')}
      </select></label><div><button type="submit">Open company</button></div>`)
    : '';
  if (!actor || !company) return page({
    title:'Your workspace',description:`Signed in as ${session.user.email}`,
    body:`<div class="stack">${selector || actionForm('create','<label>Company name<input name="name" minlength="2" maxlength="100" required></label><div><button class="primary" type="submit">Create company</button></div>')}
      ${signOut}</div>`,
  });

  const [stats,staff] = await Promise.allSettled([
    forTenant(env,actor,(db) => kpis(db,actor.orgId)),
    isAdmin(actor) ? staffPanel(request,auth,actor.orgId,actor.userId) : Promise.resolve(''),
  ]);
  const metrics = stats.status === 'fulfilled'
    ? Object.entries({ Products:number.format(stats.value.products),'Low stock':number.format(stats.value.low),
      'Out of stock':number.format(stats.value.out),'Open orders':number.format(stats.value.open),
      'Open order value':currency.format(stats.value.value / 100) }).map(([label,value]) =>
        `<div class="card portal-metric"><dt>${label}</dt><dd>${value}</dd></div>`).join('')
    : '';
  const notice = new URL(request.url).searchParams.get('notice');
  const message = notice && Object.hasOwn(messages,notice) ? messages[notice] : '';
  return page({
    title:company.name, description:`${session.user.email} · ${isAdmin(actor) ? 'Manager' : 'Staff'}`, wide:true,
    body:`<div class="stack">${message ? `<p class="notice" data-state="success" role="status">${message}</p>` : ''}
      <div class="portal-actions"><a href="/billing" class="button">Plans and usage</a>${signOut}</div>
      ${selector}
      <section class="stack"><h2>Inventory overview</h2>${metrics ? `<dl class="portal-metrics">${metrics}</dl>` :
        '<div class="notice" data-state="error" role="alert">Inventory stats are temporarily unavailable. <a href="/">Try again</a></div>'}</section>
      ${staff.status === 'fulfilled' ? staff.value : '<p role="alert">Staff details are temporarily unavailable.</p>'}</div>`,
  });
}

export async function invitePage(request: Request, auth: Auth) {
  const id = identifier.safeParse(new URL(request.url).searchParams.get('id'));
  if (!id.success) return problem('Invalid invitation','Ask your manager for a new staff invitation link.',400);
  const session = await auth.api.getSession({ headers:request.headers });
  const link = new URLSearchParams({ invite:id.data }).toString();
  if (!session) return page({
    title:'Staff invitation',description:'Sign in or create an account with the email your manager invited.',
    body:`<div class="portal-actions"><a class="button primary" href="/sign-in?${link}">Sign in</a>
      <a class="button" href="/sign-up?${link}">Create account</a></div>`,
  });
  try {
    const invite = await auth.api.getInvitation({ headers:request.headers,query:{ id:id.data } });
    return page({
      title:`Join ${invite.organizationName}`,description:`Accept the invitation as ${session.user.email}.`,
      body:`<div class="stack">${actionForm('accept',`${field('invitation',id.data)}<button class="primary" type="submit">Accept invitation</button>`)}${signOut}</div>`,
    });
  } catch (error) {
    if (!isAPIError(error)) throw error;
    return page({
      title:'Invitation unavailable',description:'The link may have expired or been sent to a different email address.',status:400,
      body:`<div class="stack"><a href="/" class="button">Back to dashboard</a>${signOut}</div>`,
    });
  }
}

export async function portalAction(request: Request, auth: Auth, env: Env, origin: string) {
  if (request.method !== 'POST' || request.headers.get('origin') !== origin)
    return problem('Request unavailable','Open the dashboard and try again.',request.method === 'POST' ? 403 : 405);
  const form = await request.formData().catch(() => null);
  if (!form) return problem('Invalid request','Open the dashboard and try again.',400);
  const current = await currentCompany(request,auth,env);
  if (!current) return redirect(request,'/sign-in');
  const { session,actor } = current;
  const headers = request.headers;
  try {
    const action = form.get('action');
    if (action === 'select') {
      await auth.api.setActiveOrganization({ headers,body:{ organizationId:identifier.parse(form.get('selection')) } });
      return redirect(request,'/');
    }
    if (action === 'create') {
      const name = companyName.parse(form.get('name'));
      const company = await auth.api.createOrganization({ headers,body:{ name,slug:crypto.randomUUID() } });
      if (!company) return problem('Company unavailable','The company could not be created. Try again.',400);
      await auth.api.setActiveOrganization({ headers,body:{ organizationId:company.id } });
      return redirect(request,'/?notice=created');
    }
    if (action === 'accept') {
      const invitationId = identifier.parse(form.get('invitation'));
      await auth.api.acceptInvitation({ headers,body:{ invitationId } });
      return redirect(request,'/?notice=joined');
    }
    if (!actor || !isAdmin(actor) || form.get('company') !== actor.orgId)
      return problem('Manager access required','Select the company you manage and try again.',403);
    if (action === 'invite') {
      const address = email.parse(form.get('email'));
      await auth.api.createInvitation({ headers,body:{ email:address,role:'member',organizationId:actor.orgId } });
      return redirect(request,'/?notice=invited');
    }
    if (action === 'remove') {
      const member = identifier.parse(form.get('member'));
      const target = await env.AUTH_DB.prepare('SELECT role,userId FROM member WHERE organizationId=? AND id=?')
        .bind(actor.orgId,member).first<{ role:string;userId:string }>();
      if (target?.role !== 'member' || target.userId === session.user.id)
        return problem('Staff member unavailable','Choose a current staff member in your company.',404);
      await auth.api.removeMember({ headers,body:{ organizationId:actor.orgId,memberIdOrEmail:member } });
      return redirect(request,'/?notice=removed');
    }
    return problem('Unknown action','Open the dashboard and try again.',400);
  } catch (error) {
    if (isAPIError(error)) return problem('Could not complete the request',error.message,error.statusCode);
    if (error instanceof z.ZodError) return problem('Check the details','Enter valid information and try again.',400);
    throw error;
  }
}
