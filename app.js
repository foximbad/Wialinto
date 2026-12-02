(() => {
  const $ = (s) => document.querySelector(s);
  const authView = $("#authView"), appView = $("#appView");
  let supabaseClient, user = null, profile = null, signUpMode = false;
  let activeView = "home", activeChat = { type: "global", id: null, name: "Общий чат" };
  let messageChannel = null, messagesCount = 0, knownDialogs = [];
  const esc = (v="") => String(v).replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
  const initials = (s="N") => s.trim().slice(0,1).toUpperCase() || "N";
  const toast = (msg) => { const t=$("#toast"); t.textContent=msg; t.classList.add("show"); setTimeout(()=>t.classList.remove("show"),2800); };
  const configured = () => window.NEXORA_CONFIG && window.NEXORA_CONFIG.SUPABASE_URL.startsWith("https://") && window.NEXORA_CONFIG.SUPABASE_ANON_KEY.length > 20;

  function setAuthMode(register) {
    signUpMode=register;
    $("#authTitle").textContent=register?"Создать аккаунт":"С возвращением";
    $("#authEyebrow").textContent=register?"JOIN THE COMMUNITY":"WELCOME BACK";
    $("#authSubtitle").textContent=register?"Заполни данные — и добро пожаловать в NEXORA.":"Войди, чтобы продолжить общение.";
    $("#nameLabel").classList.toggle("hidden",!register);
    $("#displayName").required=register;
    $("#authSubmit").innerHTML=register?'Создать аккаунт <span>↗</span>':'Войти <span>↗</span>';
    $("#switchText").textContent=register?"Уже есть аккаунт?":"Впервые здесь?";
    $("#switchMode").textContent=register?"Войти":"Создать аккаунт";
    $("#password").autocomplete=register?"new-password":"current-password";
    $("#authMessage").classList.add("hidden");
  }
  $("#switchMode").addEventListener("click",()=>setAuthMode(!signUpMode));
  $("#authForm").addEventListener("submit", async e=>{
    e.preventDefault();
    if(!configured()) { showAuthMessage("Сначала подключи Supabase: открой config.js и вставь URL и публичный ключ проекта."); return; }
    const email=$("#email").value.trim(), password=$("#password").value;
    $("#authSubmit").disabled=true; $("#authSubmit").textContent="Подожди…";
    try {
      if(signUpMode) {
        const name=$("#displayName").value.trim();
        const {data,error}=await supabaseClient.auth.signUp({email,password,options:{data:{display_name:name}}});
        if(error) throw error;
        if(data.session) await enterApp(data.user);
        else showAuthMessage("Аккаунт создан. Проверь почту и подтверди адрес, затем войди.");
      } else {
        const {data,error}=await supabaseClient.auth.signInWithPassword({email,password});
        if(error) throw error;
        await enterApp(data.user);
      }
    } catch(err) { showAuthMessage(err.message || "Не удалось выполнить действие."); }
    finally { $("#authSubmit").disabled=false; $("#authSubmit").innerHTML=signUpMode?'Создать аккаунт <span>↗</span>':'Войти <span>↗</span>'; }
  });
  function showAuthMessage(msg) { $("#authMessage").textContent=msg; $("#authMessage").classList.remove("hidden"); }

  async function init() {
    if(!window.supabase) { showAuthMessage("Не удалось загрузить библиотеку Supabase. Проверь подключение к интернету."); return; }
    if(!configured()) { setAuthMode(false); showAuthMessage("Подключи Supabase в файле config.js, чтобы включить реальные аккаунты и чаты."); return; }
    supabaseClient=window.supabase.createClient(window.NEXORA_CONFIG.SUPABASE_URL,window.NEXORA_CONFIG.SUPABASE_ANON_KEY);
    const {data:{session}}=await supabaseClient.auth.getSession();
    if(session?.user) await enterApp(session.user);
    supabaseClient.auth.onAuthStateChange(async (_event,session)=>{ if(session?.user && !user) await enterApp(session.user); else if(!session) showAuth(); });
  }
  function showAuth() { user=null; profile=null; appView.classList.add("hidden"); authView.classList.remove("hidden"); }
  async function enterApp(authUser) {
    user=authUser;
    const {data:existing}=await supabaseClient.from("profiles").select("*").eq("id",user.id).maybeSingle();
    if(!existing) {
      const newProfile={id:user.id,username:(user.user_metadata?.display_name || user.email.split("@")[0]).slice(0,24),bio:"Новый участник NEXORA"};
      const {data,error}=await supabaseClient.from("profiles").upsert(newProfile).select().single();
      if(error) console.warn(error);
      profile=data || newProfile;
    } else profile=existing;
    authView.classList.add("hidden"); appView.classList.remove("hidden");
    updateProfileUI(); $("#todayDate").textContent=new Intl.DateTimeFormat("ru-RU",{day:"numeric",month:"long",year:"numeric"}).format(new Date());
    await loadRecent(); await loadDialogs(); showView("home"); subscribeMessages();
  }
  function updateProfileUI() {
    const name=profile?.username || user.email.split("@")[0];
    $("#welcomeName").textContent=name; $("#sideName").textContent=name; $("#sideEmail").textContent=user.email;
    $("#sideAvatar").textContent=initials(name);
  }
  async function loadRecent() {
    const {data}=await supabaseClient.from("messages").select("id,content,created_at,sender_id,recipient_id").or(`sender_id.eq.${user.id},recipient_id.eq.${user.id}`).order("created_at",{ascending:false}).limit(5);
    const box=$("#recentMessages");
    if(!data?.length){box.innerHTML='<div class="empty-state">Пока нет сообщений. Загляни в общий чат и начни разговор.</div>';return;}
    const ids=[...new Set(data.map(m=>m.sender_id))];
    const {data:people}=await supabaseClient.from("profiles").select("id,username").in("id",ids);
    const map=Object.fromEntries((people||[]).map(p=>[p.id,p.username]));
    box.innerHTML=data.map(m=>`<div class="recent-item"><div class="avatar">${esc(initials(map[m.sender_id]||"N"))}</div><div><b>${esc(map[m.sender_id]||"Участник")}</b><p>${esc(m.content)}</p></div><time>${formatTime(m.created_at)}</time></div>`).join("");
    $("#messageCount").textContent=data.length;
  }
  function formatTime(d){return new Date(d).toLocaleTimeString("ru-RU",{hour:"2-digit",minute:"2-digit"});}
  async function loadDialogs() {
    const {data}=await supabaseClient.from("messages").select("sender_id,recipient_id,created_at").or(`sender_id.eq.${user.id},recipient_id.eq.${user.id}`).not("recipient_id","is","null").order("created_at",{ascending:false}).limit(100);
    const ids=[...new Set((data||[]).map(m=>m.sender_id===user.id?m.recipient_id:m.sender_id).filter(Boolean))];
    if(!ids.length){$("#dialogList").innerHTML='<div class="empty-side">Пока нет диалогов</div>';knownDialogs=[];return;}
    const {data:people}=await supabaseClient.from("profiles").select("id,username").in("id",ids);
    knownDialogs=people||[];
    $("#dialogList").innerHTML=knownDialogs.map(p=>`<button class="dialog-link" data-user="${p.id}"><span class="avatar tiny">${esc(initials(p.username))}</span><span>${esc(p.username)}</span><i></i></button>`).join("");
    $("#dialogList").querySelectorAll("[data-user]").forEach(b=>b.addEventListener("click",()=>openDirect(b.dataset.user)));
  }
  function subscribeMessages() {
    if(messageChannel) supabaseClient.removeChannel(messageChannel);
    messageChannel=supabaseClient.channel("nexora-live")
      .on("postgres_changes",{event:"INSERT",schema:"public",table:"messages"},payload=>{
        const m=payload.new;
        if(activeView==="chat" && (activeChat.type==="global" ? !m.recipient_id : (m.sender_id===activeChat.id||m.recipient_id===activeChat.id))) appendMessage(m);
        loadRecent(); loadDialogs();
      }).subscribe();
  }
  function showView(view) {
    activeView=view;
    document.querySelectorAll(".nav-item[data-view]").forEach(b=>b.classList.toggle("active",b.dataset.view===view));
    const names={home:"Обзор",global:"Общий чат",people:"Люди",settings:"Настройки",chat:activeChat.name};
    $("#pageName").textContent=names[view]||"NEXORA";
    if(view==="home") renderHome();
    if(view==="global") openGlobal();
    if(view==="people") renderPeople();
    if(view==="settings") renderSettings();
    if(view==="chat") renderChat();
    $("#sidebar").classList.remove("open");
  }
  function renderHome(){ $("#content").innerHTML=`<section class="welcome-row"><div><div class="eyebrow">ТВОЁ ПРОСТРАНСТВО</div><h1>Привет, <span>${esc(profile.username)}</span><span class="green-dot">.</span></h1><p class="muted">Хороший день, чтобы начать интересный разговор.</p></div><div class="date-chip">${new Date().toLocaleDateString("ru-RU",{day:"numeric",month:"long"})}</div></section><section class="hero-card"><div class="hero-copy"><div class="eyebrow">THE WORLD IS ONE MESSAGE AWAY</div><h2>Твоя следующая<br>история начинается <em>здесь.</em></h2><p>Заходи в общий чат, находи людей и создавай новые диалоги.</p><button class="primary-btn" data-action="global">Открыть общий чат <span>↗</span></button></div><div class="hero-graphic"><div class="graphic-ring ring1"></div><div class="graphic-ring ring2"></div><div class="graphic-center">N<span>✳</span></div><div class="graphic-orb orb1"></div><div class="graphic-orb orb2"></div><div class="graphic-orb orb3"></div></div><div class="hero-index">01 <span>/ 03</span></div></section><section class="stats-grid"><article class="stat-card"><span class="stat-icon">◉</span><small>ТВОЙ СТАТУС</small><strong>На связи</strong><span class="stat-foot"><i class="live-dot"></i> Аккаунт активен</span></article><article class="stat-card"><span class="stat-icon">✉</span><small>СООБЩЕНИЯ</small><strong id="messageCount">${messagesCount}</strong><span class="stat-foot">Последние сообщения</span></article><article class="stat-card"><span class="stat-icon">⌕</span><small>ВОЗМОЖНОСТИ</small><strong>∞</strong><span class="stat-foot">Новые знакомства</span></article></section><section class="lower-grid"><article class="panel activity-panel"><div class="panel-head"><div><div class="eyebrow">RECENT ACTIVITY</div><h3>Последние сообщения</h3></div><button class="text-btn" data-action="global">Перейти в чат ↗</button></div><div id="recentMessages" class="recent-list"><div class="empty-state">Загрузка…</div></div></article><article class="panel tip-panel"><div class="tip-symbol">✳</div><div class="eyebrow">NEXORA TIP</div><h3>Будь собой.<br>Начни с простого.</h3><p>Иногда одно короткое «привет» становится началом отличной дружбы.</p><button class="outline-btn" data-action="people">Найти людей ↗</button></article></section>`;
    loadRecent();}
  function openGlobal(){activeChat={type:"global",id:null,name:"Общий чат"};showView("chat");}
  async function openDirect(id){
    if(id===user.id){toast("Это твой профиль 🙂");return;}
    const p=knownDialogs.find(x=>x.id===id) || (await supabaseClient.from("profiles").select("id,username").eq("id",id).single()).data;
    activeChat={type:"direct",id,name:p?.username||"Личный диалог"};showView("chat");
  }
  async function renderChat(){
    $("#pageName").textContent=activeChat.name;
    $("#content").innerHTML=`<div class="chat-layout"><div class="chat-heading"><div><div class="eyebrow">${activeChat.type==="global"?"PUBLIC ROOM":"PRIVATE CONVERSATION"}</div><h1>${esc(activeChat.name)}</h1><p class="muted">${activeChat.type==="global"?"Общайся со всеми участниками NEXORA.":"Личная переписка один на один."}</p></div><span class="status-pill"><i></i> LIVE</span></div><section class="chat-panel"><div class="chat-feed" id="chatFeed"><div class="empty-state">Загружаем сообщения…</div></div><form class="composer" id="messageForm"><input id="messageInput" maxlength="2000" placeholder="Напиши сообщение…" autocomplete="off" required><button class="send-btn" type="submit">↑</button></form><div class="composer-hint">Enter — отправить <span>Будь уважителен к другим участникам</span></div></section></div>`;
    await loadMessages();
    $("#messageForm").addEventListener("submit",sendMessage);
  }
  async function loadMessages(){
    let q=supabaseClient.from("messages").select("id,sender_id,recipient_id,content,created_at").order("created_at",{ascending:true}).limit(100);
    if(activeChat.type==="global") q=q.is("recipient_id",null);
    else q=q.or(`and(sender_id.eq.${user.id},recipient_id.eq.${activeChat.id}),and(sender_id.eq.${activeChat.id},recipient_id.eq.${user.id})`);
    const {data,error}=await q;
    if(error){$("#chatFeed").innerHTML='<div class="empty-state">Не удалось загрузить сообщения.</div>';return;}
    const ids=[...new Set((data||[]).map(m=>m.sender_id))];
    let people=[];
    if(ids.length){const res=await supabaseClient.from("profiles").select("id,username").in("id",ids);people=res.data||[];}
    const map=Object.fromEntries(people.map(p=>[p.id,p.username]));
    const feed=$("#chatFeed"); feed.innerHTML="";
    if(!data?.length) feed.innerHTML='<div class="empty-state">Здесь пока тихо. Напиши первое сообщение ✨</div>';
    (data||[]).forEach(m=>appendMessage(m,map[m.sender_id]));
    feed.scrollTop=feed.scrollHeight;
  }
  function appendMessage(m,username){
    const feed=$("#chatFeed"); if(!feed)return;
    const empty=feed.querySelector(".empty-state"); if(empty)empty.remove();
    const mine=m.sender_id===user.id;
    const name=username || (mine?profile.username:"Участник");
    const el=document.createElement("div");el.className=`message-row ${mine?"mine":""}`;el.dataset.id=m.id;
    el.innerHTML=`${mine?"":`<div class="avatar tiny">${esc(initials(name))}</div>`}<div class="message-body">${mine?"":`<div class="message-author">${esc(name)}</div>`}<div class="bubble">${esc(m.content)}</div><time>${formatTime(m.created_at)}</time></div>`;
    feed.appendChild(el);feed.scrollTop=feed.scrollHeight;
  }
  async function sendMessage(e){
    e.preventDefault();const input=$("#messageInput"),content=input.value.trim();if(!content)return;
    input.disabled=true;
    const row={sender_id:user.id,recipient_id:activeChat.type==="direct"?activeChat.id:null,content};
    const {error}=await supabaseClient.from("messages").insert(row);
    input.disabled=false;
    if(error){toast("Не удалось отправить сообщение: "+error.message);return;}
    input.value="";messagesCount++;loadRecent();
  }
  async function renderPeople(){
    $("#content").innerHTML=`<div class="page-heading"><div class="eyebrow">COMMUNITY</div><h1>Найди своих<span class="green-dot">.</span></h1><p class="muted">Ищи участников NEXORA и начинай личные разговоры.</p></div><div class="search-bar"><span>⌕</span><input id="peopleSearch" placeholder="Поиск по имени пользователя…"><span class="search-shortcut">ENTER</span></div><div id="peopleResults" class="people-grid"><div class="empty-state">Загружаем участников…</div></div>`;
    await searchPeople("");
    $("#peopleSearch").addEventListener("input",e=>searchPeople(e.target.value));
  }
  let searchTimer;
  async function searchPeople(term){
    clearTimeout(searchTimer);searchTimer=setTimeout(async()=>{
      let q=supabaseClient.from("profiles").select("id,username,bio").neq("id",user.id).order("username").limit(30);
      if(term.trim())q=q.ilike("username",`%${term.trim().replace(/[%_]/g,"")}%`);
      const {data,error}=await q;const box=$("#peopleResults");if(!box)return;
      if(error){box.innerHTML='<div class="empty-state">Ошибка поиска.</div>';return;}
      if(!data?.length){box.innerHTML='<div class="empty-state">Никого не нашли. Попробуй другое имя.</div>';return;}
      box.innerHTML=data.map(p=>`<article class="person-card"><div class="avatar large">${esc(initials(p.username))}</div><div class="person-info"><b>${esc(p.username)}</b><span>${esc(p.bio||"Участник NEXORA")}</span></div><button class="outline-btn start-chat" data-id="${p.id}">Написать ↗</button></article>`).join("");
      box.querySelectorAll(".start-chat").forEach(b=>b.addEventListener("click",()=>openDirect(b.dataset.id)));
    },180);
  }
  function renderSettings(){
    $("#content").innerHTML=`<div class="page-heading"><div class="eyebrow">PREFERENCES</div><h1>Настройки<span class="green-dot">.</span></h1><p class="muted">Управляй своим профилем и аккаунтом.</p></div><section class="settings-card"><div class="settings-profile"><div class="avatar large">${esc(initials(profile.username))}</div><div><h3>${esc(profile.username)}</h3><p>${esc(user.email)}</p></div></div><form id="profileForm" class="settings-form"><label>Имя пользователя<input id="profileName" maxlength="24" value="${esc(profile.username)}" required></label><label>О себе<textarea id="profileBio" maxlength="160" rows="3" placeholder="Расскажи немного о себе…">${esc(profile.bio||"")}</textarea></label><button class="primary-btn" type="submit">Сохранить изменения ↗</button></form></section><section class="settings-card danger-card"><div><h3>Выход из аккаунта</h3><p>Заверши текущую сессию на этом устройстве.</p></div><button class="outline-btn" id="settingsLogout">Выйти</button></section>`;
    $("#profileForm").addEventListener("submit",async e=>{e.preventDefault();const username=$("#profileName").value.trim();const bio=$("#profileBio").value.trim();const {data,error}=await supabaseClient.from("profiles").update({username,bio}).eq("id",user.id).select().single();if(error){toast(error.message);return;}profile=data;updateProfileUI();toast("Профиль сохранён");});
    $("#settingsLogout").addEventListener("click",logout);
  }
  async function logout(){await supabaseClient.auth.signOut();showAuth();}
  document.querySelectorAll("[data-view]").forEach(b=>b.addEventListener("click",()=>showView(b.dataset.view)));
  document.addEventListener("click",e=>{const b=e.target.closest("[data-action]");if(b)showView(b.dataset.action);});
  $("#logoutBtn").addEventListener("click",logout);
  $("#topProfile").addEventListener("click",()=>showView("settings"));
  $("#menuToggle").addEventListener("click",()=>$("#sidebar").classList.add("open"));
  $("#closeSidebar").addEventListener("click",()=>$("#sidebar").classList.remove("open"));
  $("#refreshChats").addEventListener("click",loadDialogs);
  init();
})();