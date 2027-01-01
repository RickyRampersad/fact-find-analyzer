/* The client's page for the service questionnaire, on the branch homepage's look. Same 20 questions as on WhatsApp.
   t = question, h = a line of help, o = answers, f = the follow-up asked on Yes. */
const Q = [
  {"t": "Are you satisfied with Guardian Life's service?", "h": "An honest answer helps us most.", "o": ["Yes", "No"]},
  {"t": "Is there anything about your policy you would like explained?", "o": ["Yes", "No"], "f": {"k": "f2", "t": "What would you like explained?", "o": ["My benefits", "My premiums", "My beneficiary", "Something else"]}},
  {"t": "Are you happy with the explanations you've been given so far?", "o": ["Yes", "No"]},
  {"t": "Are you happy with your policies and how you pay?", "o": ["Yes", "No"]},
  {"t": "Is there any problem that was not sorted out for you?", "h": "If so, your agent sees this first.", "o": ["Yes", "No"], "f": {"k": "f5", "t": "What was not sorted out?", "o": ["A claim", "A payment", "A change I asked for", "Something else"]}},
  {"t": "How often should your agent contact you?", "h": "We'll go by what suits you.", "o": ["Every 3 months", "Every 6 months", "Every 12 months"]},
  {"t": "Do you or your spouse have other policies with Guardian Life?", "h": "So we see the full picture.", "o": ["Yes", "No", "Not sure"]},
  {"t": "Do you have policies anywhere else?", "h": "So we never suggest what you already have.", "o": ["Yes", "No", "Not sure"]},
  {"t": "Are your name and address correct on your policy?", "h": "So your letters and payments reach you.", "o": ["Yes", "No"]},
  {"t": "Is your date of birth correct on your policy?", "h": "A wrong date can delay a claim.", "o": ["Yes", "No"]},
  {"t": "Is your beneficiary still correct?", "h": "This is who the money goes to.", "o": ["Yes", "No", "Not sure"]},
  {"t": "Does your beneficiary know where your policies are kept?", "h": "So they know where to look if they ever need to.", "o": ["Yes", "No", "Not sure"]},
  {"t": "Do you have a current Will?", "h": "A Will helps your family settle your affairs without delay.", "o": ["Yes", "No", "Not sure"]},
  {"t": "Are you in a group life or health plan at work?", "h": "It may already cover some of what you need.", "o": ["Yes", "No", "Not sure"]},
  {"t": "Have you planned for your income if you could not work?", "h": "For example, after an illness or an accident.", "o": ["Yes", "No", "Not sure"]},
  {"t": "Do you own your home?", "h": "A home is often the biggest thing a family has to protect.", "o": ["Yes", "No"]},
  {"t": "When was your financial plan last reviewed?", "h": "Life changes, and your plan should keep up.", "o": ["This year", "1 to 2 years ago", "Longer, or never"]},
  {"t": "Is there a friend or relative we could help?", "h": "Only if you wish.", "o": ["Yes", "No"]},
  {"t": "Do you know someone who may like a career in life insurance?", "h": "Good people often come to us through people like you.", "o": ["Yes", "No"]},
  {"t": "Do you have any questions for us?", "h": "Your agent will come with the answer.", "o": ["Yes", "No"]}
];
/* Not on Guardian Life's form: asked by the branch, so the meeting starts with what the client cares about. */
const M = {
  m1: { t: 'What is on your mind most today?', h: 'Your agent reads this first, so your meeting begins with you.', o: ['Protect my family', 'Health costs', "Children's future", 'My retirement', 'Easier premiums', 'A problem to fix', 'Something else'] },
  w1: { t: 'Thinking back, why did you buy your policy?', h: 'It helps us see if it still does what you wanted.', o: ['Protect my family', 'To save or invest', 'For my retirement', 'For my children', 'My home or loan', 'For health costs', 'I was advised to', "I don't remember"] },
  w2: { t: 'How has your policy helped you so far?', h: 'Every answer is useful, even "not yet".', o: ['Peace of mind', 'It paid a claim', 'My savings grew', 'Used for a loan', 'Not used it yet', 'Not sure it has'] },
  m3: { t: 'When is the best time to reach you?', o: ['Mornings', 'Afternoons', 'Evenings'] },
  p1: { t: 'How do you pay for your policy today?', h: "So we can show you the easiest way.", o: ['From my bank', 'From my salary', 'Cash or cheque', 'Card each time', 'Card, automatic', 'Online each time', 'Not sure'] },
  p2: { t: 'Did you know you can pay by credit card, or set up automatic payment online?', o: ['Yes, show me how', 'Tell me more', 'Happy as I am'] },
  p3: { t: 'Would you like help with it?', o: ['No, thank you', 'I need help'] }
};
/* Paying by hand, or not sure: these clients hear about the easier ways. PORTAL is the address Guardian Life gives on its own payments page. */
const BYHAND = ['Cash or cheque', 'Online each time', 'Not sure'], PORTAL = 'https://www.myggonline.app';
exports.BYHAND = BYHAND; exports.PORTAL = PORTAL;
const PARTS = { 1: ['Our service', ''], 7: ['Your policies', "You're doing well. Next, a few details, so nothing is out of date."], 13: ['Your family and protection', "More than halfway. These show us if your family is protected the way you'd want."], 18: ['Last ones', 'Nearly there.'] };
const esc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');
const radios = (k, o) => '<div class="o">' + o.map(v => '<label><input type="radio" name="' + k + '" value="' + esc(v) + '" required><span>' + esc(v) + '</span></label>').join('') + '</div>';
const extra = k => '<fieldset><legend>' + esc(M[k].t) + '</legend>' + (M[k].h ? '<p class="s">' + esc(M[k].h) + '</p>' : '') + radios(k, M[k].o) + '</fieldset>';
const CSS = `:root{--ground:#faf9f2;--card:#fff;--ink:#0d3f5e;--body:#2b3b47;--muted:#5b6670;--action:#00728d;--line:#e4e0d4;--bad:#a4262c;--text:'Inter',system-ui,-apple-system,'Segoe UI',Arial,sans-serif;--display:'Inter Tight','Inter',system-ui,Arial,sans-serif}
*{box-sizing:border-box}html{-webkit-text-size-adjust:100%;scroll-padding-top:84px}body{margin:0;background:var(--ground);color:var(--body);font:1rem/1.55 var(--text)}
.w{max-width:680px;margin:0 auto;padding:0 20px}header{position:sticky;top:0;background:var(--ground);border-bottom:1px solid var(--line);z-index:2}
header .w{display:flex;justify-content:space-between;align-items:center;gap:12px;padding-top:14px;padding-bottom:14px}header b{display:block;font:700 1.0625rem/1.2 var(--display);color:var(--ink)}header span{font-size:.875rem;color:var(--muted)}
#n{font-weight:600;color:var(--ink);white-space:nowrap}h1{font:700 clamp(1.75rem,6vw,2.5rem)/1.1 var(--display);letter-spacing:-.02em;color:var(--ink);margin:32px 0 10px;text-wrap:balance}
h2{font:700 1.25rem/1.2 var(--display);color:var(--ink);margin:36px 0 4px}p{margin:0 0 12px}.s{color:var(--muted);font-size:.9375rem}
fieldset{border:0;border-bottom:1px solid var(--line);margin:0;padding:18px 0;min-width:0}legend{font-weight:600;color:var(--ink);padding:0;margin-bottom:10px;float:left;width:100%}legend+*{clear:both}
.o{display:flex;flex-wrap:wrap;gap:10px}.o label{position:relative}.o input{position:absolute;opacity:0;inset:0;width:100%;height:100%;margin:0;cursor:pointer}
.o span{display:block;min-width:84px;text-align:center;padding:11px 18px;border:1.5px solid #c9cfd3;border-radius:10px;background:var(--card);font-weight:500}
.o input:checked+span{background:var(--ink);border-color:var(--ink);color:#fff}.o input:focus-visible+span{outline:3px solid var(--action);outline-offset:2px}
.t{display:block;font-weight:600;color:var(--ink);margin:18px 0 0}.t input,.t textarea{display:block;width:100%;margin-top:6px;padding:12px 14px;border:1.5px solid #c9cfd3;border-radius:10px;background:var(--card);font:1rem/1.4 var(--text);color:var(--body)}
.t :focus{outline:3px solid var(--action);outline-offset:1px}.fu{margin-top:16px;padding-left:16px;border-left:3px solid var(--action)}.fu p{font-weight:600;color:var(--ink)}
button{width:100%;margin:28px 0 10px;min-height:54px;border:0;border-radius:12px;background:var(--action);color:#fff;font:700 1.0625rem/1 var(--text);cursor:pointer}button:disabled{opacity:.6}
#pg img{display:block;width:100%;border:1px solid var(--line);border-radius:6px;margin:0 0 14px;background:#fff}#v button{margin:14px 0 0}.q{background:transparent;border:1.5px solid var(--action);color:var(--action)}#v h1:focus{outline:none}#e,#ve{color:var(--bad);font-weight:600;min-height:1.5em}.miss>legend,.fu.miss p{color:var(--bad)}.miss>.o span{border-color:var(--bad)}footer{color:var(--muted);font-size:.875rem;padding:24px 0 48px}.bar{height:5px;background:#ece8dc}.bar i{display:block;height:5px;width:0;transition:width .25s}[hidden]{display:none!important}.done{padding:56px 0}.pt{margin:0 0 14px;padding-left:20px}.pt li{margin:3px 0}.me{display:flex;align-items:center;gap:14px;margin:28px 0 0}.me img,.me i{width:64px;height:64px;border-radius:50%;flex:none;object-fit:cover}.me i{display:grid;place-items:center;background:var(--ink);color:#fff;font:700 1.25rem/1 var(--display)}.me b{display:block;font:700 1.125rem/1.25 var(--display);color:var(--ink)}.me span{color:var(--muted);font-size:.9375rem}.me+h1{margin-top:20px}#k{background:#eef5f6;border-radius:10px;padding:12px 14px;color:var(--ink);font-size:.9375rem}#k button{all:unset;cursor:pointer;color:var(--action);font-weight:600;text-decoration:underline;margin-right:16px;display:inline-block}#k button:focus-visible{outline:3px solid var(--action);outline-offset:2px}.pdf{display:block;text-align:center;padding:15px;border:1.5px solid var(--action);border-radius:12px;color:var(--action);font-weight:700;text-decoration:none;margin:18px 0}details{border-bottom:1px solid var(--line);padding:14px 0}summary{font-weight:600;color:var(--ink);cursor:pointer}details p{margin:10px 0 0}.pdf:focus-visible,summary:focus-visible{outline:3px solid var(--action);outline-offset:2px}#u button+button{margin-top:0}.test{background:#a4262c;color:#fff;text-align:center;font-weight:600;padding:6px 12px;font-size:.875rem}`;
const shell = (body, test) => `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>Service questionnaire, Ricky Rampersad Branch</title><meta name="theme-color" content="#faf9f2"><style>${CSS}</style></head><body>${test ? '<div class="test">TEST, please use a made-up client</div>' : ''}<header><div class="w"><div><b>Ricky Rampersad Branch</b><span>Guardian Life of the Caribbean</span></div><span id="n"></span></div><div class="bar"><i id="g"></i></div></header><div class="w">${body}<footer>Private and confidential. Your form goes to your agent, who prepares it for your signature.</footer></div>`;
exports.closed = msg => shell('<div class="done"><h1>Service questionnaire</h1><p>' + esc(msg) + '</p></div>') + '</body></html>';
/* a = the agent this client's link came from. No photo on file: their initials. */
const face = a => a && a.name ? '<div class="me">' + (a.photo ? '<img src="data:image/png;base64,' + a.photo + '" alt="">' : '<i aria-hidden="true">' + esc(a.name.split(' ').map(w => w[0]).filter((c, i, all) => !i || i === all.length - 1).join('')) + '</i>') + '<div><b>' + esc(a.name) + '</b><span>Your agent, Ricky Rampersad Branch</span></div></div>' : '';
const pay = () => '<fieldset><legend>' + esc(M.p1.t) + '</legend><p class="s">' + esc(M.p1.h) + '</p>' + radios('p1', M.p1.o) + '<div class="fu" data-for="p1" data-on="' + BYHAND.join('|') + '" hidden><p>' + esc(M.p2.t) + '</p>' + radios('p2', M.p2.o) + '</div><div class="fu" data-for="p2" data-on="Yes, show me how|Tell me more" hidden><p>Paying by card or automatically</p><p style="font-weight:400;color:var(--body)">With automatic payment the premium goes by itself, so your cover does not depend on remembering a date. You set it up yourself on <a href="' + PORTAL + '" target="_blank" rel="noopener">myGGonline</a>, Guardian Life\'s own website. Please check there that your policy can use it. We never ask for your card number.</p>' + radios('p3', M.p3.o) + '</div></fieldset>';
/* k = the client's name and the end of their policy number, given once by their agent, so they are never asked. */
exports.form = (test, agent, k) => shell(`<main id="m">${face(agent)}<h1>${k ? 'Good day, ' + esc(k.hi) : 'Service questionnaire'}</h1><p>${agent && agent.name ? esc(agent.name) : 'Your agent'} is preparing for your meeting, and would like to start with what matters most to you.</p><ul class="pt"><li>About 5 minutes, nearly all taps</li>${k ? '' : '<li>Have your policy number with you, if you can</li>'}<li>You see your completed form before you submit</li><li>Your agent uses your answers to prepare and advise you</li></ul><p><b>Nothing is signed yet.</b> This helps us understand your concerns before you decide anything.</p><p>There are no wrong answers, and "Not sure" is a good answer too.</p>
<p id="k">Need to stop? Your answers are kept on this device. Open the same link here to carry on.</p>
<form id="f" novalidate>${extra('m1')}${k ? '<h2>About you</h2><p>We have you as <b>' + esc(k.name) + '</b>, ' + (k.none ? 'no policy with us yet' : 'policy ending <b>' + esc(k.end) + '</b>') + '. If that is not you, please close this page and tell your agent.</p><input type="hidden" name="name" value="-"><input type="hidden" name="pol" value="' + (k.none ? 'None yet' : '-') + '">' : `<h2>About you</h2><label class="t">Your full name, as it is on your policy<input name="name" autocomplete="name" maxlength="120" required></label>
<label class="t">Your policy number<input name="pol" maxlength="120" required></label><p class="s" style="margin-top:6px">If there is more than one, put them all here. If you don't have it with you, write "Not with me". If you have no policy yet, write "None yet".</p>`}
<p class="s" id="nw" hidden>As you have no policy with us yet, we've skipped the policy questions. The rest are about you and your family.</p><div id="own">${extra('w1')}${extra('w2')}${Q.map((q, i) => (i === 12 ? pay() + '</div>' : '') + (PARTS[i + 1] ? '<h2>' + PARTS[i + 1][0] + '</h2>' + (PARTS[i + 1][1] ? '<p class="s">' + PARTS[i + 1][1] + '</p>' : '') : '') + '<fieldset><legend>' + (i + 1) + '. ' + esc(q.t) + '</legend>' + (q.h ? '<p class="s">' + esc(q.h) + '</p>' : '') + radios('a' + (i + 1), q.o) + (q.f ? '<div class="fu" data-for="a' + (i + 1) + '" hidden><p>' + esc(q.f.t) + '</p>' + radios(q.f.k, q.f.o) + '</div>' : '') + '</fieldset>').join('')}
<h2>Your meeting</h2>${extra('m3')}
<label class="t">Anything you would like to add? (if you wish)<textarea name="note" rows="4" maxlength="1500"></textarea></label><p class="s" style="margin-top:6px">Please leave out ID numbers, bank details and anything medical.</p>
<button id="b">See my form</button><p id="e" role="alert"></p></form><section id="v" hidden><h1 tabindex="-1">Your form, filled in for you</h1><p>Please check every line, then tap Submit. Nothing is signed yet.</p><div id="pg"></div><button id="y" type="button">Submit</button><button id="c" class="q" type="button">Change an answer</button><p id="ve" role="alert"></p></section></main>`, test) + `<script>
const g=document.getElementById('g'),f=document.getElementById('f'),n=document.getElementById('n'),e=document.getElementById('e'),b=document.getElementById('b');
const has=k=>!!f.querySelector('input[name="'+k+'"]:checked');
const own=document.getElementById('own'),nw=document.getElementById('nw');
function skip(){const x=/^\\W*(none|no policy|no policies)\\b/i.test(f.pol.value);if(own.hidden!==x){own.hidden=x;nw.hidden=!x}}
function count(){skip();let c=0;for(let i=1;i<=20;i++)if(has('a'+i)&&!(i<13&&own.hidden))c++;if(own.hidden)c+=12;n.textContent=c+' of 20';g.style.width=c*5+'%';g.style.background=c<=6?'#f28c28':c<=13?'#e6b800':'#2e9e5b'}
f.addEventListener('change',ev=>{const k=ev.target.name;ask(k,ev.target.value);const s=ev.target.closest('fieldset');if(s)s.classList.remove('miss');const u=ev.target.closest('.fu');if(u)u.classList.remove('miss');e.textContent='';count();keep()});f.addEventListener('input',()=>{count();keep()});
function ask(k,v){f.querySelectorAll('.fu').forEach(d=>{if(d.dataset.for===k){d.hidden=!(d.dataset.on||'Yes').split('|').includes(v);if(d.hidden)d.querySelectorAll('input').forEach(x=>{x.checked=false;if(x.name==='p2')ask('p2','')})}})}
/* Save and finish later: on the client's own device only, under this link, and gone once the answers are sent, cleared or 14 days old. */
const K='sq'+location.pathname.split('/').pop();
function keep(){try{const d={};new FormData(f).forEach((v,k)=>{if(v)d[k]=v});localStorage.setItem(K,JSON.stringify({t:Date.now(),d}))}catch(x){}}
function drop(){try{localStorage.removeItem(K)}catch(x){}}
try{for(const k of Object.keys(localStorage))if(/^sq[a-f0-9]{48}$/.test(k)&&!(JSON.parse(localStorage.getItem(k)).t>Date.now()-12096e5))localStorage.removeItem(k);
const s=JSON.parse(localStorage.getItem(K)||'null');if(s&&Object.keys(s.d).length){for(const k in s.d){const v=s.d[k],x=f.elements[k];if(!x||x.type==='hidden')continue;if(x.length===undefined||x.tagName)x.value=v;else{x.value=v;ask(k,v)}}
const p=document.getElementById('k');p.textContent='Welcome back. Your answers so far are here. ';const link=(t,go)=>{const c=document.createElement('button');c.type='button';c.textContent=t;c.onclick=go;p.append(c)};
const z=[...f.querySelectorAll('.o')].find(o=>!o.closest('[hidden]')&&!o.querySelector(':checked'));if(z&&f.querySelector('.o :checked'))link('Go to where I stopped',()=>(z.closest('.fu')||z.closest('fieldset')).scrollIntoView({behavior:'smooth',block:'center'}));
link('Start again',()=>{drop();f.reset();f.querySelectorAll('.fu').forEach(d=>d.hidden=true);count();p.textContent='Cleared. You can start again.'})}}catch(x){}
count();
/* After the form: would they like an update on their policy? The sample contract for their type of policy, and plain answers taken from it. */
function update(u,send){
const el=(t,x,c)=>{const d=document.createElement(t);if(x)d.textContent=x;if(c)d.className=c;return d};
const say=t=>t.split('\\n\\n').filter(Boolean).map(x=>{const d=el('p');x.split('*').forEach((w,i)=>d.append(i%2?el('b',w):w));return d});
const btn=(t,go,c)=>{const d=el('button',t,c);d.type='button';d.onclick=go;return d};
const show=(...x)=>{u.replaceChildren(...x);const h=u.querySelector('h2');if(h){h.tabIndex=-1;h.style.outline='none';h.focus()}};
const bye=t=>show(...say(t||'You can close this page.'));
const sorry='We could not do that just now. Your form is already with your agent, and they can help you with this.';
const go=async(text,b)=>{b.disabled=true;b.textContent='One moment...';const r=await send({do:'sample',text:text||''});
if(r.state==='ask'){const l=el('label','The year you were born','t'),i=el('input'),er=el('p','');er.setAttribute('role','alert');er.style.cssText='color:var(--bad);font-weight:600';i.inputMode='numeric';i.maxLength=4;i.autocomplete='bday-year';l.append(i);
const y=btn('Continue',()=>/^(19|20)[0-9][0-9]$/.test(i.value.trim())?go(i.value.trim(),y):(er.textContent='Please use four numbers, for example 1980.',i.focus()));show(el('h2','To keep your policy private'),...say(text?r.say:'Please tell us the year you were born.'),l,er,y);i.focus();return}
if(r.state==='agent'||r.state==='late'){bye(r.say);return}
if(r.state!=='ok'){bye(sorry);return}
const a=el('a','Open the sample contract (PDF)','pdf'),raw=atob(r.pdf),by=new Uint8Array(raw.length);for(let i=0;i<raw.length;i++)by[i]=raw.charCodeAt(i);a.href=URL.createObjectURL(new Blob([by],{type:'application/pdf'}));a.download='Sample contract, '+r.name+'.pdf';
const q=el('label','Ask your agent a question','t'),x=el('textarea'),m=el('p','','s');x.rows=3;x.maxLength=900;q.append(x);m.setAttribute('role','status');
const s=btn('Send my question',async()=>{if(!x.value.trim()){x.focus();return}s.disabled=true;s.textContent='Sending...';const z=await send({do:'question',text:x.value});s.disabled=false;s.textContent='Send my question';if(z.state==='ok'){x.value='';m.textContent='Your agent has your question. You can send another, or close this page.'}else m.textContent='We could not send it just now. Please try again in a minute.'});
show(el('h2','Your type of policy: '+r.name),...say(r.say),a,el('h2','What would you like to know?'),el('p','These answers come from the sample contract. Your own contract decides.','s'),...r.topics.map(t=>{const d=el('details');d.append(el('summary',t[0]),el('p',t[1]));return d}),el('h2','Something else?'),q,s,m)};
const y=btn('Yes, please',()=>go('',y)),h=el('h2','Would you like an update on your policy?');
u.replaceChildren(h,el('p','You can see a sample contract for your type of policy, with the main points in plain words.'),y,btn('Not now',()=>bye(),'q'))}
f.addEventListener('submit',async ev=>{ev.preventDefault();e.textContent='';
for(const k of ['name','pol'])if(!f[k].value.trim()){e.textContent=k==='name'?'Please add your full name.':'Please add your policy number.';f[k].focus();return}
let first=null,left=0;f.querySelectorAll('.o').forEach(o=>{if(o.closest('[hidden]'))return;if(!o.querySelector(':checked')){const s=o.closest('.fu')||o.closest('fieldset');left++;s.classList.add('miss');first=first||s}});
if(first){e.textContent=left===1?'One question is still to be answered.':left+' questions are still to be answered.';first.scrollIntoView({behavior:'smooth',block:'center'});return}
const pick=()=>{const d={};new FormData(f).forEach((v,k)=>d[k]=v);return d},v=document.getElementById('v'),y=document.getElementById('y'),ve=document.getElementById('ve'),pg=document.getElementById('pg');
const send=async d=>{try{return await(await fetch(location.pathname,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(d)})).json()}catch(x){return{}}};
const why=r=>r.state==='used'||r.state==='ended'?'This link has ended. Please ask your agent for a new one.':'We could not do that just now. Your answers are kept. Please try again in a minute.';
b.disabled=true;b.textContent='Filling in your form...';const p=await send({...pick(),stage:'preview'});b.disabled=false;b.textContent='See my form';
if(p.state!=='ok'){e.textContent=why(p);return}
pg.replaceChildren(...p.pages.map((x,i)=>{const m=new Image();m.src='data:image/png;base64,'+x;m.alt='Page '+(i+1)+' of your service questionnaire, filled in with your answers';return m}));
f.hidden=true;v.hidden=false;ve.textContent='';for(const x of document.querySelectorAll('main>:not(#v)'))x.hidden=true;scrollTo(0,0);v.querySelector('h1').focus({preventScroll:true});
document.getElementById('c').onclick=()=>{for(const x of document.querySelectorAll('main>*'))x.hidden=x===v;scrollTo(0,0)};
y.onclick=async()=>{y.disabled=true;y.textContent='Sending...';const r=await send(pick());
if(r.state==='ok'){drop();const m=document.getElementById('m');m.className='done';m.innerHTML='<h1>Thank you.</h1><p>Your information will be reviewed by your agent, and the DocuSign documents will be sent to you for your signature.</p>'+(r.next?'<section id="u"></section>':'<p>You can close this page.</p>');n.textContent='';scrollTo(0,0);if(r.next)update(document.getElementById('u'),send)}
else{y.disabled=false;y.textContent='Submit';ve.textContent=why(r)}}});
</script></body></html>`;
/* "None yet" in place of a policy number. The WhatsApp desk skips on the same words. */
exports.NONE = /^\W*(none|no policy|no policies)\b/i;
exports.Q = Q;
exports.M = M;
