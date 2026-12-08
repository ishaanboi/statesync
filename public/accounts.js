const $ = id => document.getElementById(id);
const identityKey = 'statesync-active-account';
let current;
let mailEnabled=false;
let mailDemo=false;
export let googleEnabled = false;
const identity = () => current?.id || 'guest';
export const identityHeader = () => ({'X-StateSync-Account':identity()});
export const scopeSuffix = () => current ? '-account-'+current.id : '';
const roomURL = id => '/?workspace='+encodeURIComponent(id);
async function api(path, data) {
  const response = await fetch(path,{method:data ? 'POST':'GET',cache:'no-store',signal:AbortSignal.timeout(8000),
    headers:{...identityHeader(),...(data && {'Content-Type':'application/json'})},body:data && JSON.stringify(data)});
  const result = await response.json();
  if (!response.ok) throw new Error(result.message || 'Reconnect and try again.');
  return result;
}
function storeUser(user) {
  current=user;
  if (user) localStorage.setItem(identityKey,JSON.stringify(user));
  else localStorage.removeItem(identityKey);
}
export async function identify() {
  try {
    const response=await fetch('/api/account',{cache:'no-store',signal:AbortSignal.timeout(3500)});
    if (!response.ok) throw Error();
    const data=await response.json();
    storeUser(data.user);
    googleEnabled=data.google;
    mailEnabled=data.mail;
    mailDemo=data.mailDemo;
  } catch {
    try { current=JSON.parse(localStorage.getItem(identityKey)); } catch { current=null; }
  }
}
export function setupAccounts({workspace,prepare,adopt,hasState,flush}) {
  const dialog=$('account-dialog'), status=$('account-status');
  const params = new URLSearchParams(location.search);
  const library = params.has('library');
  async function showLibrary() {
    $('loading').hidden=true;
    $('signin').hidden=true;
    $('product-home').hidden=true;
    document.querySelector('.topbar').hidden=true;
    $('library-page').hidden=false;
    $('library-email').textContent=current.email;
    document.title='My workspaces | StateSync';
    try {
      const {entries}=await api('/api/account/workspaces');
      $('library-count').textContent=entries.length ? entries.length + (entries.length===1?' workspace':' workspaces') : '';
      $('library-empty').hidden=Boolean(entries.length);
      $('library-entries').replaceChildren(...entries.map(item=>{
        const link=document.createElement('a');
        link.href=roomURL(item.workspace);
        link.className='library-item';
        const icon=document.createElement('span'); icon.className='library-item-icon'; icon.textContent='▦';
        const title=document.createElement('h3'); title.textContent=item.title || 'Untitled dashboard';
        const detail=document.createElement('p'); detail.textContent=item.step+(item.device?' · '+item.device:'');
        const footer=document.createElement('span'); footer.className='library-item-footer'; footer.textContent='Open workspace  ↗';
        link.append(icon,title,detail,footer);
        return link;
      }));
    } catch(error) { $('library-status').textContent=error.message; }
  }
  async function newWorkspace() {
    try { const result=await api('/api/workspaces',{}); location.assign(roomURL(result.workspace)); }
    catch(error) { $('library-status').textContent=error.message; }
  }
  $('library-create').onclick=newWorkspace;
  $('library-empty-create').onclick=newWorkspace;
  $('library-logout').onclick=async()=>{
    try { await api('/api/account/logout',{}); storeUser(null); location.replace('/?workspaces'); }
    catch(error) { $('library-status').textContent=error.message; }
  };

  async function refresh() {
    renderProfile();
    $('account-methods').hidden=Boolean(current);
    $('account-form').hidden=true;
    $('account-guest').hidden=Boolean(workspace && !hasState());
    $('account-heading').textContent=current?'Your account':'Sign in';
    $('account-library').hidden=!current;
    $('entry-account').textContent=current?'My workspaces':'Sign in or create account';
    $('editor-account').setAttribute('aria-label',current?'My workspaces':'Save to account');
    $('editor-account').dataset.label=current?'My workspaces':'Save to account';
    $('try-demo').textContent=current?'New workspace':'Continue as guest';
    $('account-info').textContent=current?current.email:'Save your workspace and resume it on another device.';
    $('google-login').disabled=!googleEnabled;
    $('google-login').textContent=googleEnabled?'Continue with Google':'Google sign-in unavailable';
    if (!current) return;
    const {entries}=await api('/api/account/workspaces');

    $('account-save').hidden=!workspace || !hasState() || entries.some(item=>item.workspace===workspace);

  }
  const fail=error=>{status.textContent=error.message || 'Reconnect and try again.';};
  const originalDialogParent = dialog.parentElement;
  function open() {
    if (!dialog.open) {
      if (!workspace) {
        document.querySelector('.entry-card').append(dialog);
        $('entry-options').hidden=true;
        dialog.classList.add('account-inline');
        dialog.show();
      } else {
        originalDialogParent.append(dialog);
        dialog.classList.remove('account-inline');
        dialog.showModal();
      }
    }
    status.textContent='';
    refresh().then(()=>{
      if (!current) {
        $('account-form').before($('google-login'));
        emailForm('login');
      }
    }).catch(fail);
  }
  dialog.addEventListener('close',()=>{
    if ($('google-login').parentElement !== $('account-methods')) $('account-methods').append($('google-login'));
    if (dialog.classList.contains('account-inline')) {
      $('entry-options').hidden=false;
      dialog.classList.remove('account-inline');
      originalDialogParent.append(dialog);
    }
  });
  $('entry-account').onclick=()=>current ? location.assign('/?library') : open();
  $('editor-account').onclick=async()=>{
    if (!current) { open(); return; }
    try {
      await prepare();
      const {entries}=await api('/api/account/workspaces');
      if (entries.some(item=>item.workspace===workspace)) location.assign('/?library');
      else open();
    } catch(error) { open(); fail(error); }
  };
  function renderProfile() {
    $('editor-profile').hidden=!current || !workspace;
    document.querySelectorAll('.account-address').forEach(item=>{item.textContent=current?.email || '';});
    document.querySelectorAll('.account-avatar').forEach(avatar=>{
      avatar.replaceChildren();
      if (current?.picture) {
        const image=document.createElement('img');
        image.src=current.picture;
        image.alt='';
        image.referrerPolicy='no-referrer';
        image.onerror=()=>{avatar.textContent=(current.email || '?')[0].toUpperCase();};
        avatar.append(image);
      } else avatar.textContent=(current?.email || '?')[0].toUpperCase();
    });
  }
  renderProfile();
  document.querySelectorAll('.menu-logout').forEach(button=>{
    button.onclick=()=>workspace ? $('account-logout').click() : $('library-logout').click();
  });
  $('account-mode').onchange=()=>{
    const mode=$('account-mode'),reset=mode.value==='reset';
    $('account-submit').textContent=mode.selectedOptions[0].textContent;
    $('account-password').autocomplete=mode.value==='login'?'current-password':'new-password';
    $('password-label').textContent=reset?'New password':'Password';
    const verify=mode.value==='register';
    $('account-username').hidden=!verify;
    $('username-label').hidden=!verify;
    $('account-username').required=verify;
    $('account-email-label').textContent=mode.value==='login'?'Username or email':'Email';
    $('account-email').type=mode.value==='login'?'text':'email';
    $('account-email').autocomplete=mode.value==='login'?'username':'email';
    $('recovery-label').hidden=!(reset || verify);
    $('recovery-input').required=reset || verify;
    $('code-title').textContent=verify?'Email verification code':'Recovery code';
    $('mail-code').hidden=mode.value==='login';
    $('mail-code').disabled=!mailEnabled;
    $('mail-code').textContent=mailEnabled?'Email me a code':'Email verification unavailable';
    $('email-demo-note').hidden=!mailDemo || mode.value==='login';
    $('account-heading').textContent=verify?'Create account':reset?'Reset password':'Sign in';
    $('account-info').textContent=verify?'Create your StateSync account to save and resume your work.':reset?'Use your recovery code or request an email code.':'Use your StateSync account to continue your work.';
    $('account-switch').textContent=mode.value==='login'?'Create account':'Back to sign in';
    $('account-forgot').hidden=mode.value!=='login';
    $('google-login').hidden=mode.value!=='login';
  };
  function emailForm(mode) {
    $('account-methods').hidden=true;
    $('account-form').hidden=false;
    $('account-mode').value=mode;
    $('account-mode').onchange();
    $(mode==='register'?'account-username':'account-email').focus();
  }
  $('email-login').onclick=()=>emailForm('login');
  $('email-register').onclick=()=>emailForm('register');
  $('account-switch').onclick=()=>{status.textContent=''; emailForm($('account-mode').value==='login'?'register':'login');};
  $('account-forgot').onclick=()=>{status.textContent=''; emailForm('reset');};
  $('other-methods').onclick=()=>{
    dialog.close();
    if (!workspace) $('try-demo').click();
  };
  $('account-guest').onclick=()=>{
    dialog.close();
    if (!hasState()) $('try-demo').click();
  };
  $('mail-code').onclick=async()=>{
    const button=$('mail-code');
    button.disabled=true;
    try {
      await api('/api/account/code',{email:$('account-email').value,purpose:$('account-mode').value});
      status.textContent='Check your inbox for a code. It expires in 10 minutes.';
    } catch(error){fail(error);}
    finally {button.disabled=!mailEnabled;}
  };
  const pendingKey='statesync-claim-after-login';
  async function saveWorkspace() {
    await api('/api/w/'+workspace+'/save',{});
    await adopt();
    sessionStorage.removeItem(pendingKey);
  }
  $('account-form').onsubmit=async event=>{
    event.preventDefault();
    const submit=$('account-submit');
    submit.disabled=true;
    try {
      await prepare();
      const result=await api('/api/account/'+$('account-mode').value,{email:$('account-email').value,username:$('account-username').value,password:$('account-password').value,recoveryCode:$('recovery-input').value});
      $('account-form').reset();
      storeUser(result.user);
      if (result.recoveryCode) {
        $('recovery-output').hidden=false;
        $('recovery-output').querySelector('input').value=result.recoveryCode;
      }
      if (workspace && hasState()) {sessionStorage.setItem(pendingKey,workspace); await saveWorkspace();}
      await refresh();
      status.textContent=workspace && hasState()?'Workspace saved to your account.':'Signed in.';
      dialog.addEventListener('close',()=>location.assign('/?library'),{once:true});
      if (!result.recoveryCode) location.assign('/?library');
    } catch(error) {fail(error); if(current) refresh().catch(fail);}
    finally {submit.disabled=false;}
  };
  $('google-login').onclick=async()=>{
    try {
      await prepare();
      if (workspace && hasState()) sessionStorage.setItem(pendingKey,workspace);
      location.assign('/auth/google'+(workspace?'?workspace='+workspace:''));
    } catch(error) {fail(error);}
  };
  $('account-save').onclick=async()=>{
    try {await prepare(); await saveWorkspace(); await refresh();status.textContent='Workspace saved.';} catch(error){fail(error);}
  };
  $('account-logout').onclick=async()=>{
    try {
      await prepare();
      if (!await flush() && !$('account-export').dataset.ack) {
        $('account-export').hidden=false;
        throw Error('Some edits are only on this device. Download a backup or reconnect to sync before signing out.');
      }
      await api('/api/account/logout',{});
      storeUser(null);
      location.replace('/?workspaces');
    } catch(error){ if (!dialog.open) { originalDialogParent.append(dialog); dialog.classList.remove('account-inline'); dialog.showModal(); } $('account-library').hidden=false; fail(error); }
  };
  $('account-export').onclick=()=>{
    $('download-backup').click();
    $('account-export').dataset.ack='yes';
    status.textContent='Backup requested. Choose Sign out when ready.';
  };
  window.addEventListener('storage',event=>{if(event.key===identityKey && event.newValue!==JSON.stringify(current)) location.reload();});
  window.addEventListener('pageshow',event=>{if(event.persisted) location.reload();});
  $('home-account').textContent=current?'My workspaces':'Sign in';
  const returning=Boolean(workspace && current && sessionStorage.getItem(pendingKey)===workspace);
  if (new URLSearchParams(location.search).has('authError')) {open(); status.textContent='Sign-in did not finish. Try again.';}
  else if (library && current) showLibrary();
  else if (library && !current) location.replace('/?workspaces&account');
  else if (!workspace && params.has('workspaces') && current) location.replace('/?library');
  else if (!workspace && params.has('workspaces') && params.has('account')) open();
  else { $('entry-account').textContent=current?'My workspaces':'Sign in or create account'; $('try-demo').textContent=current?'New workspace':'Continue as guest';}
  return returning ? saveWorkspace().catch(error=>{open();fail(error);}) : Promise.resolve();
}
