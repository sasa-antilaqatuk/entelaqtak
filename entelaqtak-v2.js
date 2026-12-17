(() => {
  'use strict';

  const CONFIG = {
    url: 'https://dbetanrnhdabuachxdhc.supabase.co',
    publishableKey: 'sb_publishable_C2IK6I_dArVgsJayOHajVw_BM2zLK2i'
  };
  const STORAGE_KEY = 'entelaqtak-v1';
  const OWNER_KEY = 'entelaqtak-workspace-owner';
  const ACCOUNT_CACHE_PREFIX = 'entelaqtak-account-cache-v1:';
  const GUEST_CACHE_KEY = 'entelaqtak-guest-cache-v1';
  const RECOVERY_KEY = 'entelaqtak-corrupt-backup-v1';
  const $ = id => document.getElementById(id);
  const isObject = value => value && typeof value === 'object' && !Array.isArray(value);
  const defaults = {
    schemaVersion: 5,
    ideas: [],
    packs: [],
    productionProjects: [],
    posts: [],
    metrics: [],
    challenge: { completed: [] },
    focus: { text: '', done: false },
    scriptTemplates: [],
    prePublishChecks: {},
    settings: { aiMode: 'remote' }
  };

  function normalizeState(source) {
    const initial = Object.assign({}, defaults, isObject(source) ? source : {});
    ['ideas', 'packs', 'productionProjects', 'posts', 'metrics', 'scriptTemplates'].forEach(key => {
      initial[key] = Array.isArray(initial[key]) ? initial[key].filter(isObject) : [];
    });
    if (!isObject(initial.challenge)) initial.challenge = { completed: [] };
    const legacyChallengeDays = Array.from({ length: 30 }, (_, index) => initial.challenge[index] === true ? index + 1 : null).filter(Boolean);
    const savedChallengeDays = Array.isArray(initial.challenge.completed) ? initial.challenge.completed.map(Number).filter(day => Number.isInteger(day) && day >= 1 && day <= 30) : [];
    initial.challenge = Object.assign({}, initial.challenge, {
      completed: Array.from(new Set([...legacyChallengeDays, ...savedChallengeDays])).sort((a, b) => a - b)
    });
    if (!isObject(initial.focus)) initial.focus = { text: '', done: false };
    if (!isObject(initial.settings)) initial.settings = { aiMode: 'remote' };
    if (!isObject(initial.prePublishChecks)) initial.prePublishChecks = {};
    if (!isObject(initial.lastAiResults)) initial.lastAiResults = {};
    return initial;
  }

  function accountCacheKey(userId) {
    return ACCOUNT_CACHE_PREFIX + String(userId || '');
  }

  function readJsonStorage(key) {
    try {
      const raw = localStorage.getItem(key);
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      return isObject(parsed) ? parsed : null;
    } catch (error) {
      console.warn('تعذر قراءة نسخة مساحة العمل المحفوظة:', key, error);
      return null;
    }
  }

  function readAccountCache(userId) {
    return userId ? normalizeState(readJsonStorage(accountCacheKey(userId))) : null;
  }

  function writeWorkspaceCache(key, source) {
    try {
      localStorage.setItem(key, JSON.stringify(source));
      return true;
    } catch (error) {
      console.warn('تعذر تحديث النسخة المحلية الاحتياطية:', key, error);
      return false;
    }
  }

  function hasWorkspaceData(source) {
    if (!isObject(source)) return false;
    return ['ideas', 'packs', 'productionProjects', 'posts', 'metrics', 'scriptTemplates']
      .some(key => Array.isArray(source[key]) && source[key].length > 0) ||
      Boolean(source.lastAiResults && Object.keys(source.lastAiResults).length) ||
      Boolean(source.focus && String(source.focus.text || '').trim()) ||
      Boolean(source.challenge && Array.isArray(source.challenge.completed) && source.challenge.completed.length);
  }

  function cacheCurrentAccount() {
    const owner = localStorage.getItem(OWNER_KEY);
    if (currentUser && owner === currentUser.id) {
      writeWorkspaceCache(accountCacheKey(currentUser.id), state);
    }
  }

  function restoreGuestWorkspace() {
    const guest = readJsonStorage(GUEST_CACHE_KEY);
    localStorage.removeItem(OWNER_KEY);
    state = normalizeState(guest || null);
    saveLocal(false);
  }

  function readState() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      return normalizeState(raw ? JSON.parse(raw) : null);
    } catch (error) {
      console.warn('تعذر قراءة مساحة العمل المحلية. تم الاحتفاظ بنسخة من البيانات التالفة للاستعادة.', error);
      try {
        const raw = localStorage.getItem(STORAGE_KEY);
        if (raw) localStorage.setItem(RECOVERY_KEY, raw);
      } catch (backupError) {
        console.warn('تعذر حفظ نسخة الاستعادة المحلية:', backupError);
      }
      return normalizeState(null);
    }
  }

  let state = readState();
  let currentView = 'home';
  let currentUser = null;
  let sbClient = null;
  let authSdkPromise = null;
  let cloudSaveTimer = null;
  let cloudSaving = false;
  let cloudSavePending = false;
  let latestPack = null;
  let menuOpen = false;

  const viewLabels = {
    home: 'الرئيسية',
    ideas: 'أفكار المحتوى',
    script: 'كاتب السكريبت',
    studio: 'استوديو المحتوى',
    production: 'استوديو الإنتاج',
    repurpose: 'إعادة تدوير المحتوى',
    titles: 'العناوين والصورة',
    seo: 'مساعد SEO',
    calendar: 'تقويم النشر',
    analytics: 'متابعة الأداء',
    challenge: 'تحدي 30 يوم',
    settings: 'الإعدادات والبيانات'
  };

  function escapeHtml(value) {
    return String(value == null ? '' : value).replace(/[&<>"']/g, char => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
    }[char]));
  }

  function records(key) {
    return Array.isArray(state[key]) ? state[key] : [];
  }

  function makeId() {
    if (window.crypto && typeof window.crypto.randomUUID === 'function') return window.crypto.randomUUID();
    return 'id-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 9);
  }

  function showToast(message) {
    const node = $('toast');
    if (!node) return;
    node.textContent = message;
    node.classList.add('show');
    clearTimeout(window.__entelaqtakToastTimer);
    window.__entelaqtakToastTimer = setTimeout(() => node.classList.remove('show'), 2600);
  }

  function updateStatus() {
    const badge = $('accountBadge');
    if (badge) {
      badge.innerHTML = currentUser
        ? '<span class="status-dot"></span> حساب متصل'
        : '<span class="status-dot" style="background:var(--amber)"></span> حفظ على الجهاز';
    }
    const name = $('accountName');
    if (name) {
      const username = currentUser && currentUser.user_metadata && currentUser.user_metadata.username;
      name.textContent = currentUser ? (username || currentUser.email || 'حسابك') : 'غير مسجل الدخول';
    }
    const status = $('syncStatus');
    if (status) status.textContent = currentUser ? 'المزامنة السحابية متاحة لهذا الحساب.' : 'بياناتك محفوظة على هذا الجهاز. سجّل الدخول للمزامنة.';
    const signOut = $('signOutButton');
    if (signOut) signOut.disabled = !currentUser;
  }

  function saveLocal(allowCloud) {
    try {
      state.schemaVersion = 5;
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
      cacheCurrentAccount();
      updateStatus();
      if (allowCloud !== false) queueCloudSave();
    } catch (error) {
      console.error('Local workspace save failed:', error);
      showToast('مساحة التخزين ممتلئة. صدّر نسخة احتياطية قبل متابعة العمل.');
    }
  }

  function queueCloudSave() {
    if (!currentUser) return;
    const owner = localStorage.getItem(OWNER_KEY);
    if (owner && owner !== currentUser.id) return;
    clearTimeout(cloudSaveTimer);
    cloudSaveTimer = setTimeout(saveCloudWorkspace, 1400);
  }

  function mergeRows(localRows, remoteRows) {
    const map = new Map();
    (Array.isArray(remoteRows) ? remoteRows : []).forEach((item, index) => {
      if (isObject(item)) map.set(String(item.id || 'remote-' + index), item);
    });
    (Array.isArray(localRows) ? localRows : []).forEach((item, index) => {
      if (isObject(item)) map.set(String(item.id || 'local-' + index), item);
    });
    return Array.from(map.values());
  }

  function mergeWorkspace(local, remote) {
    const merged = Object.assign({}, defaults, isObject(remote) ? remote : {}, isObject(local) ? local : {});
    ['ideas', 'packs', 'productionProjects', 'posts', 'metrics', 'scriptTemplates'].forEach(key => {
      merged[key] = mergeRows(local && local[key], remote && remote[key]);
    });
    merged.challenge = Object.assign({}, remote && remote.challenge || {}, local && local.challenge || {});
    merged.lastAiResults = Object.assign({}, remote && remote.lastAiResults || {}, local && local.lastAiResults || {});
    return merged;
  }

  function formatDate(date) {
    if (!date) return 'بدون تاريخ';
    try {
      return new Intl.DateTimeFormat('ar-EG', { day: 'numeric', month: 'short', year: 'numeric' }).format(new Date(date + 'T12:00:00'));
    } catch (_) {
      return date;
    }
  }

  function today() {
    const date = new Date();
    const local = new Date(date.getTime() - date.getTimezoneOffset() * 60000);
    return local.toISOString().slice(0, 10);
  }

  function outputHtml(key, placeholder) {
    const text = state.lastAiResults && state.lastAiResults[key];
    return '<div class="ai-output' + (text ? '' : ' placeholder') + '" id="output-' + key + '">' +
      (text ? escapeHtml(text) : escapeHtml(placeholder || 'النتيجة هتظهر هنا بعد التوليد.')) + '</div>' +
      (text ? '<div class="ai-toolbar"><button class="btn btn-quiet btn-sm" data-action="copy-output" data-key="' + key + '">نسخ النتيجة</button></div>' : '');
  }

  function pageHead(title, description, kicker) {
    return '<div class="view-head"><div><span class="kicker">' + escapeHtml(kicker || 'مساحة عملك') + '</span><h1>' +
      escapeHtml(title) + '</h1><p>' + escapeHtml(description) + '</p></div></div>';
  }

  function statCard(label, value, icon, note) {
    return '<article class="stat-card"><div class="stat-top"><span>' + escapeHtml(label) +
      '</span><span class="stat-icon">' + icon + '</span></div><strong class="stat-value">' +
      escapeHtml(value) + '</strong><span class="stat-note">' + escapeHtml(note || '') + '</span></article>';
  }

  function recordCard(title, subtitle, tag, type, id) {
    return '<article class="record-card"><div><h3>' + escapeHtml(title || 'بدون عنوان') +
      '</h3><p>' + escapeHtml(subtitle || '') + '</p><div class="record-meta"><span class="tag">' +
      escapeHtml(tag || 'مسودة') + '</span></div></div><div class="record-actions"><button class="btn btn-danger btn-sm" data-action="delete-record" data-type="' +
      escapeHtml(type) + '" data-id="' + escapeHtml(id) + '" aria-label="حذف">حذف</button></div></article>';
  }

  function renderHome() {
    const ideas = records('ideas');
    const packs = records('packs');
    const projects = records('productionProjects');
    const posts = records('posts');
    const metrics = records('metrics');
    const views = metrics.reduce((sum, item) => sum + (Number(item.views) || 0), 0);
    const completed = state.challenge.completed.length;
    const nextPost = posts.filter(item => item.date && item.date >= today()).sort((a, b) => a.date.localeCompare(b.date))[0];
    const recent = packs.slice(-3).reverse();
    return '<section class="welcome-grid"><article class="welcome-panel"><span class="eyebrow">من الفكرة إلى النشر</span>' +
      '<h1>خلّي صناعة المحتوى <span>أوضح وأسهل.</span></h1><p>خطّط لأفكارك، اكتب سكريبتاتك، جهّز إنتاجك، وتابع نتائجك من مكان واحد — من غير زحمة أدوات ولا خطوات ضايعة.</p>' +
      '<div class="welcome-actions"><button class="btn btn-primary" data-view="production">ابدأ مشروع محتوى <span>←</span></button><button class="btn btn-quiet" data-view="ideas">استكشف أفكار المحتوى</button></div></article>' +
      '<article class="panel focus-panel"><div><span class="kicker">خطوتك الجاية</span><h3>' + escapeHtml(nextPost ? nextPost.title : 'ابدأ بأول فكرة عندك') +
      '</h3><p>' + escapeHtml(nextPost ? 'موعدك القادم: ' + formatDate(nextPost.date) : 'اختار مهمة واحدة وابدأ فيها دلوقتي.') + '</p></div><div><div class="progress-track"><span style="width:' + Math.min(100, completed / 30 * 100) + '%"></span></div><div class="progress-meta"><span>تحدي الاستمرارية</span><b>' + completed + ' / 30 يوم</b></div></div></article></section>' +
      '<section class="stats-grid">' + statCard('أفكار محفوظة', ideas.length, '✧', 'أفكارك في مكان واحد') +
      statCard('مشاريع الإنتاج', projects.length, '◈', 'مشاريع قيد التجهيز') +
      statCard('مواعيد النشر', posts.length, '▦', 'خطة النشر الخاصة بك') +
      statCard('المشاهدات المسجلة', views.toLocaleString('en-US'), '↗', 'أرقام أدخلتها بنفسك') + '</section>' +
      '<div class="home-columns"><section class="panel"><div class="panel-head"><h2>ابدأ من هنا</h2><small>اختصارات الأدوات</small></div><div class="quick-grid">' +
      quickLink('ideas', '✧', 'أفكار المحتوى', 'ولّد أفكارًا جديدة') + quickLink('script', '✍', 'كاتب السكريبت', 'حوّل الموضوع لسكريبت') +
      quickLink('studio', '▧', 'استوديو المحتوى', 'جهّز حزمة متكاملة') + quickLink('production', '◈', 'استوديو الإنتاج', 'نظّم مراحل مشروعك') +
      quickLink('calendar', '▦', 'تقويم النشر', 'رتّب مواعيدك') + quickLink('analytics', '⌁', 'متابعة الأداء', 'راجع نتائجك') +
      '</div></section><section class="panel"><div class="panel-head"><h2>آخر شغلك</h2><button class="btn btn-quiet btn-sm" data-view="studio">كل الحزم</button></div>' +
      (recent.length ? '<div class="record-list">' + recent.map(item => recordCard(item.topic, item.script ? item.script.slice(0, 90) : item.description, item.platform || 'حزمة محتوى', 'packs', item.id)).join('') + '</div>' :
        '<div class="empty-state"><strong>لسه مفيش حزم محفوظة</strong>أول حزمة محتوى هتظهر هنا بعد ما تجهزها.</div>') +
      '</section></div>';
  }

  function quickLink(view, icon, title, description) {
    return '<button class="quick-link" data-view="' + view + '"><span class="nav-icon">' + icon +
      '</span><span><strong>' + title + '</strong><small>' + description + '</small></span></button>';
  }

  function renderIdeas() {
    const list = records('ideas').slice().reverse();
    return pageHead('أفكار المحتوى', 'اجمع أفكارك، رتّب زواياها، وابدأ من فكرة واضحة بدل ما تحتار كل مرة.', 'تخطيط المحتوى') +
      '<div class="content-layout"><section class="panel"><div class="panel-head"><h2>ولّد أفكارًا جديدة</h2><small>مساعد الأفكار</small></div>' +
      '<div class="form-grid"><div class="field full"><label for="ideaTopic">المجال أو الموضوع</label><input id="ideaTopic" class="control" placeholder="مثال: قصص كرة القدم، التقنية، الترفيه..."></div>' +
      '<div class="field"><label for="ideaPlatform">المنصة</label><select id="ideaPlatform" class="control"><option>YouTube</option><option>YouTube Shorts</option><option>TikTok</option><option>Instagram</option><option>Facebook</option></select></div>' +
      '<div class="field"><label for="ideaAudience">الجمهور</label><input id="ideaAudience" class="control" placeholder="مثال: شباب مهتمين بالقصص"></div>' +
      '<div class="field full"><label for="ideaAngle">زاوية أو شرط إضافي</label><textarea id="ideaAngle" class="control" placeholder="اكتب نوع الأفكار أو الأسلوب اللي تفضله..."></textarea></div></div>' +
      '<div class="form-actions"><button class="btn btn-primary" data-action="generate-ideas">ولّد 10 أفكار بالذكاء الاصطناعي</button><button class="btn btn-quiet" data-action="save-idea">احفظ فكرة يدويًا</button></div>' +
      '<div class="divider"></div><div class="panel-head"><h3>نتيجة المساعد</h3></div>' + outputHtml('ideas', 'اكتب المجال واضغط على توليد الأفكار.') +
      '</section><section class="panel"><div class="panel-head"><h2>مكتبة أفكارك</h2><small>' + list.length + ' فكرة محفوظة</small></div>' +
      (list.length ? '<div class="record-list">' + list.map(item => recordCard(item.title, item.angle || item.niche, item.platform || 'فكرة', 'ideas', item.id)).join('') + '</div>' :
        '<div class="empty-state"><strong>مكتبتك لسه فاضية</strong>احفظ أول فكرة ليك، وهتلاقيها هنا في أي وقت.</div>') + '</section></div>';
  }

  function renderScript() {
    return pageHead('كاتب السكريبت', 'حوّل فكرتك إلى مسودة مرتبة، بخطاف ومحاور وانتقالات وخاتمة.', 'الكتابة والتحرير') +
      '<div class="content-layout"><section class="panel"><div class="panel-head"><h2>تفاصيل السكريبت</h2><small>ابدأ بموضوع واضح</small></div>' +
      '<div class="form-grid"><div class="field full"><label for="scriptTopic">موضوع الفيديو</label><input id="scriptTopic" class="control" placeholder="اكتب موضوع الفيديو أو عنوانه المبدئي"></div>' +
      '<div class="field"><label for="scriptPlatform">المنصة</label><select id="scriptPlatform" class="control"><option>YouTube</option><option>YouTube Shorts</option><option>TikTok</option><option>Instagram Reels</option></select></div>' +
      '<div class="field"><label for="scriptDuration">المدة</label><select id="scriptDuration" class="control"><option>60 ثانية</option><option>3 دقائق</option><option selected>8 دقائق</option><option>10 دقائق</option><option>15 دقيقة</option><option>20 دقيقة</option></select></div>' +
      '<div class="field"><label for="scriptTone">النبرة</label><select id="scriptTone" class="control"><option>عامية مصرية بيضاء</option><option>فصحى مبسطة</option><option>حماسية وسريعة</option><option>وثائقية وسردية</option><option>كوميدية خفيفة</option></select></div>' +
      '<div class="field"><label for="scriptAvoid">حاجات أتجنبها</label><input id="scriptAvoid" class="control" placeholder="مثال: السياسة، الحشو، المبالغة"></div></div>' +
      '<div class="form-actions"><button class="btn btn-primary" data-action="generate-script">اكتب السكريبت</button><button class="btn btn-quiet" data-action="save-script">احفظ السكريبت كمشروع</button></div>' +
      '<p class="form-note">الناتج مسودة أولى. راجع الأسماء والتواريخ والمعلومات قبل التسجيل والنشر.</p></section>' +
      '<section class="panel output-panel"><div class="panel-head"><h2>مسودة السكريبت</h2><small>قابلة للنسخ والتعديل</small></div>' +
      outputHtml('script', 'السكريبت اللي هيتولد هيظهر هنا. تقدر تنسخه وتحفظه ضمن حزم المحتوى.') + '</section></div>';
  }

  function renderStudio() {
    const list = records('packs').slice().reverse();
    return pageHead('استوديو المحتوى', 'جهّز حزمة متكاملة تبدأ من الخطاف وتنتهي بوصف النشر وملاحظات التنفيذ.', 'من الفكرة إلى الحزمة') +
      '<div class="content-layout"><section class="panel"><div class="panel-head"><h2>إنشاء حزمة محتوى</h2><small>الموضوع والجمهور والهدف</small></div>' +
      '<div class="form-grid"><div class="field full"><label for="packTopic">موضوع المحتوى</label><input id="packTopic" class="control" placeholder="مثال: قصة صعود لاعب من النسيان للقمة"></div>' +
      '<div class="field"><label for="packNiche">المجال</label><input id="packNiche" class="control" placeholder="رياضة، ترفيه، تعليم..."></div>' +
      '<div class="field"><label for="packPlatform">المنصة</label><select id="packPlatform" class="control"><option>YouTube</option><option>YouTube Shorts</option><option>TikTok</option><option>Instagram Reels</option></select></div>' +
      '<div class="field"><label for="packAudience">الجمهور</label><input id="packAudience" class="control" placeholder="مين المفروض يشوف المحتوى؟"></div>' +
      '<div class="field"><label for="packDuration">المدة المستهدفة</label><select id="packDuration" class="control"><option>60 ثانية</option><option>5 دقائق</option><option selected>8 دقائق</option><option>10 دقائق</option><option>15 دقيقة</option></select></div>' +
      '<div class="field full"><label for="packNotes">ملاحظات أو قيود</label><textarea id="packNotes" class="control" placeholder="النبرة، المعلومات اللي لازم تظهر، الحاجات اللي نتجنبها..."></textarea></div></div>' +
      '<div class="form-actions"><button class="btn btn-primary" data-action="generate-pack">أنشئ حزمة المحتوى</button><button class="btn btn-quiet" data-action="save-pack">احفظ آخر نتيجة</button></div>' +
      '<p class="form-note">الحزمة تشمل خطافًا وعناوين وسكريبت ووصفًا وكلمات مفتاحية وفكرة للصورة ولقطات مقترحة.</p></section>' +
      '<section class="panel output-panel"><div class="panel-head"><h2>مخرجات الحزمة</h2><small>راجعها قبل اعتمادها</small></div>' +
      outputHtml('pack', 'هتظهر مخرجات الحزمة هنا. بعد التوليد تقدر تحفظها في مكتبتك.') + '</section></div>' +
      '<section class="panel" style="margin-top:14px"><div class="panel-head"><h2>الحزم المحفوظة</h2><small>' + list.length + ' حزمة</small></div>' +
      (list.length ? '<div class="record-list">' + list.map(item => recordCard(item.topic, item.script || item.description, item.platform || 'حزمة', 'packs', item.id)).join('') + '</div>' :
        '<div class="empty-state"><strong>مفيش حزم محفوظة لسه</strong>احفظ أول حزمة علشان ترجع لها بعدين.</div>') + '</section>';
  }

  function renderProduction() {
    const list = records('productionProjects').slice().reverse();
    return pageHead('استوديو الإنتاج', 'حوّل المحتوى إلى مشروع واضح بمراحل ومهام تقدر تتابع تنفيذها.', 'تنفيذ المشروع') +
      '<div class="content-layout"><section class="panel"><div class="panel-head"><h2>مشروع جديد</h2><small>بطاقة المشروع</small></div>' +
      '<form data-form="production"><div class="form-grid"><div class="field full"><label for="projectTitle">اسم المشروع</label><input id="projectTitle" class="control" required placeholder="اكتب اسم الفيديو أو المشروع"></div>' +
      '<div class="field"><label for="projectPlatform">المنصة</label><select id="projectPlatform" class="control"><option>YouTube</option><option>YouTube Shorts</option><option>TikTok</option><option>Instagram</option></select></div>' +
      '<div class="field"><label for="projectDue">موعد التسليم</label><input id="projectDue" type="date" class="control"></div>' +
      '<div class="field full"><label for="projectBrief">ملخص المشروع</label><textarea id="projectBrief" class="control" placeholder="الفكرة والهدف وأي تفاصيل مهمة..."></textarea></div></div>' +
      '<div class="form-actions"><button class="btn btn-primary" type="submit">إنشاء المشروع</button></div></form></section>' +
      '<section class="panel"><div class="panel-head"><h2>مراحل التنفيذ</h2><small>قائمة متابعة بسيطة</small></div>' +
      '<div class="record-list"><div class="record-card"><div><h3>01 · الفكرة والبحث</h3><p>تحديد الموضوع وتجميع المصادر ومراجعة الحقائق.</p></div><span class="tag">تخطيط</span></div>' +
      '<div class="record-card"><div><h3>02 · السكريبت</h3><p>كتابة المسودة ومراجعة الإيقاع والانتقالات.</p></div><span class="tag">كتابة</span></div>' +
      '<div class="record-card"><div><h3>03 · الإنتاج والمونتاج</h3><p>تسجيل الصوت وتجهيز اللقطات وترتيب المونتاج.</p></div><span class="tag">تنفيذ</span></div>' +
      '<div class="record-card"><div><h3>04 · النشر والمتابعة</h3><p>الصورة والعنوان والوصف وموعد النشر ومراجعة النتائج.</p></div><span class="tag">نشر</span></div></div></section></div>' +
      '<section class="panel" style="margin-top:14px"><div class="panel-head"><h2>مشاريعك</h2><small>' + list.length + ' مشروع</small></div>' +
      (list.length ? '<div class="record-list">' + list.map(item => recordCard(item.title || item.topic, item.brief || item.researchText || item.script || ('موعد التسليم: ' + formatDate(item.due)), item.status || stageLabel(item.stage), 'productionProjects', item.id)).join('') + '</div>' :
        '<div class="empty-state"><strong>مفيش مشاريع مضافة</strong>أنشئ مشروعك الأول وابدأ متابعة خطواته.</div>') + '</section>';
  }

  function renderRepurpose() {
    return pageHead('إعادة تدوير المحتوى', 'حوّل فيديو طويل أو منشور أو فكرة إلى صيغ مختلفة تناسب منصاتك.', 'استثمار المحتوى') +
      '<div class="content-layout"><section class="panel"><div class="panel-head"><h2>المحتوى الأصلي</h2><small>ابدأ بالمادة الموجودة</small></div>' +
      '<div class="field"><label for="repurposeSource">الصق النص أو ملخص المحتوى</label><textarea id="repurposeSource" class="control" style="min-height:230px" placeholder="الصق السكريبت أو وصف الفيديو أو النقاط الأساسية..."></textarea></div>' +
      '<div class="field" style="margin-top:12px"><label for="repurposeTarget">حوّله إلى</label><select id="repurposeTarget" class="control"><option>3 فيديوهات قصيرة مستقلة</option><option>منشور Facebook</option><option>منشور Instagram</option><option>سلسلة منشورات قصيرة</option><option>مقال مختصر</option><option>نص TikTok</option></select></div>' +
      '<div class="form-actions"><button class="btn btn-primary" data-action="generate-repurpose">حوّل المحتوى</button></div></section>' +
      '<section class="panel output-panel"><div class="panel-head"><h2>الصيغة الجديدة</h2><small>مع الحفاظ على الفكرة الأصلية</small></div>' +
      outputHtml('repurpose', 'النص المحوّل هيظهر هنا بعد التوليد.') + '</section></div>';
  }

  function renderTitles() {
    return pageHead('العناوين والصورة المصغّرة', 'اختبر زوايا مختلفة للعنوان، وخلي الصورة المصغّرة مفهومة من أول نظرة.', 'التغليف البصري') +
      '<div class="content-layout"><section class="panel"><div class="panel-head"><h2>تفاصيل الفيديو</h2><small>عنوان صادق وجذاب</small></div>' +
      '<div class="field"><label for="titlesTopic">موضوع الفيديو أو ملخصه</label><textarea id="titlesTopic" class="control" placeholder="اشرح الفيديو في كام سطر..."></textarea></div>' +
      '<div class="field" style="margin-top:12px"><label for="titlesPlatform">المنصة</label><select id="titlesPlatform" class="control"><option>YouTube</option><option>YouTube Shorts</option><option>TikTok</option></select></div>' +
      '<div class="form-actions"><button class="btn btn-primary" data-action="generate-titles">اقترح عناوين وأفكار صور</button></div></section>' +
      '<section class="panel output-panel"><div class="panel-head"><h2>العناوين والتصورات</h2><small>اختار الأنسب للمحتوى</small></div>' +
      outputHtml('titles', 'هنا هتظهر اقتراحات العناوين وتصورات الصور.') + '</section></div>';
  }

  function renderSeo() {
    return pageHead('مساعد SEO', 'جهّز وصفًا مفهومًا وكلمات مرتبطة فعلًا بموضوعك من غير حشو أو وعود بترندات وهمية.', 'تحسين الظهور') +
      '<div class="content-layout"><section class="panel"><div class="panel-head"><h2>بيانات المحتوى</h2><small>تحسين الوصف والكلمات</small></div>' +
      '<div class="field"><label for="seoTopic">موضوع الفيديو</label><textarea id="seoTopic" class="control" placeholder="اكتب الموضوع وأهم النقاط اللي بيتناولها الفيديو..."></textarea></div>' +
      '<div class="field" style="margin-top:12px"><label for="seoPlatform">المنصة</label><select id="seoPlatform" class="control"><option>YouTube</option><option>YouTube Shorts</option><option>TikTok</option></select></div>' +
      '<div class="form-actions"><button class="btn btn-primary" data-action="generate-seo">جهّز حزمة SEO</button></div></section>' +
      '<section class="panel output-panel"><div class="panel-head"><h2>نتيجة تحسين الظهور</h2><small>راجع ارتباط الكلمات بالموضوع</small></div>' +
      outputHtml('seo', 'الوصف والكلمات المفتاحية هتظهر هنا.') + '</section></div>';
  }

  function renderCalendar() {
    const list = records('posts').slice().sort((a, b) => String(a.date).localeCompare(String(b.date)));
    return pageHead('تقويم النشر', 'خطّط لمواعيد المحتوى وحالة كل منشور، وخلي جدولك واضح قدامك.', 'تنظيم المواعيد') +
      '<div class="content-layout"><section class="panel"><div class="panel-head"><h2>موعد نشر جديد</h2><small>أضف المهمة للتقويم</small></div>' +
      '<form data-form="post"><div class="form-grid"><div class="field full"><label for="postTitle">عنوان المحتوى</label><input id="postTitle" class="control" required placeholder="عنوان الفيديو أو المنشور"></div>' +
      '<div class="field"><label for="postPlatform">المنصة</label><select id="postPlatform" class="control"><option>YouTube</option><option>YouTube Shorts</option><option>TikTok</option><option>Instagram</option><option>Facebook</option></select></div>' +
      '<div class="field"><label for="postDate">التاريخ</label><input id="postDate" type="date" class="control" required value="' + today() + '"></div>' +
      '<div class="field"><label for="postStatus">الحالة</label><select id="postStatus" class="control"><option value="plan">مخطط</option><option value="progress">قيد التجهيز</option><option value="done">تم النشر</option></select></div></div>' +
      '<div class="form-actions"><button class="btn btn-primary" type="submit">إضافة للتقويم</button></div></form></section>' +
      '<section class="panel"><div class="panel-head"><h2>مواعيدك</h2><small>' + list.length + ' موعد</small></div>' +
      (list.length ? '<div class="record-list">' + list.map(item => recordCard(item.title, formatDate(item.date), statusLabel(item.status) + ' · ' + (item.platform || ''), 'posts', item.id)).join('') + '</div>' :
        '<div class="empty-state"><strong>تقويمك فاضي حاليًا</strong>أضف أول موعد نشر علشان تبدأ التخطيط.</div>') + '</section></div>';
  }

  function stageLabel(stage) {
    return ({ brief: 'الفكرة', research: 'البحث', script: 'السكريبت', edit: 'المونتاج', publish: 'النشر' })[stage] || 'قيد التنفيذ';
  }

  function statusLabel(status) {
    return ({ plan: 'مخطط', planned: 'مخطط', progress: 'قيد التجهيز', done: 'تم النشر' })[status] || 'مسودة';
  }

  function renderAnalytics() {
    const list = records('metrics').slice().reverse();
    const views = list.reduce((sum, item) => sum + (Number(item.views) || 0), 0);
    const likes = list.reduce((sum, item) => sum + (Number(item.likes) || 0), 0);
    const comments = list.reduce((sum, item) => sum + (Number(item.comments) || 0), 0);
    return pageHead('متابعة الأداء', 'سجّل الأرقام يدويًا وشوف تطور المحتوى بمرور الوقت. البيانات مش بتتسحب تلقائيًا من المنصات.', 'القياس والتحسين') +
      '<section class="stats-grid">' + statCard('المشاهدات', views.toLocaleString('en-US'), '↗', 'إجمالي ما سجلته') +
      statCard('الإعجابات', likes.toLocaleString('en-US'), '♡', 'إجمالي الإعجابات') +
      statCard('التعليقات', comments.toLocaleString('en-US'), '☷', 'إجمالي التعليقات') +
      statCard('المحتوى المسجل', list.length, '▤', 'عناصر متابعة الأداء') + '</section>' +
      '<div class="content-layout"><section class="panel"><div class="panel-head"><h2>إضافة نتيجة</h2><small>أدخل الأرقام بعد النشر</small></div>' +
      '<form data-form="metric"><div class="form-grid"><div class="field full"><label for="metricTitle">اسم الفيديو</label><input id="metricTitle" class="control" required placeholder="عنوان الفيديو"></div>' +
      '<div class="field"><label for="metricDate">تاريخ القياس</label><input id="metricDate" type="date" class="control" value="' + today() + '"></div>' +
      '<div class="field"><label for="metricViews">المشاهدات</label><input id="metricViews" type="number" min="0" class="control" value="0"></div>' +
      '<div class="field"><label for="metricLikes">الإعجابات</label><input id="metricLikes" type="number" min="0" class="control" value="0"></div>' +
      '<div class="field"><label for="metricComments">التعليقات</label><input id="metricComments" type="number" min="0" class="control" value="0"></div></div>' +
      '<div class="form-actions"><button class="btn btn-primary" type="submit">حفظ الأرقام</button><button class="btn btn-quiet" data-action="export-metrics" type="button">تصدير CSV</button></div></form></section>' +
      '<section class="panel"><div class="panel-head"><h2>سجل النتائج</h2><small>' + list.length + ' سجل</small></div>' +
      (list.length ? '<div class="table-wrap"><table class="data-table"><thead><tr><th>الفيديو</th><th>التاريخ</th><th>مشاهدات</th><th>إعجابات</th><th>تعليقات</th></tr></thead><tbody>' +
        list.map(item => '<tr><td>' + escapeHtml(item.title) + '</td><td>' + escapeHtml(formatDate(item.date)) + '</td><td>' + (Number(item.views) || 0).toLocaleString('en-US') + '</td><td>' + (Number(item.likes) || 0).toLocaleString('en-US') + '</td><td>' + (Number(item.comments) || 0).toLocaleString('en-US') + '</td></tr>').join('') +
        '</tbody></table></div>' : '<div class="empty-state"><strong>مفيش أرقام مسجلة</strong>أضف أول نتيجة بعد نشر المحتوى.</div>') + '</section></div>';
  }

  function renderChallenge() {
    const completed = state.challenge.completed;
    const done = completed.length;
    const days = Array.from({ length: 30 }, (_, index) => index + 1);
    return pageHead('تحدي 30 يوم', 'ابنِ عادة نشر وتطوير مستمرة بخطوة صغيرة كل يوم.', 'الاستمرارية') +
      '<section class="panel"><div class="panel-head"><div><h2>رحلة الثلاثين يوم</h2><small class="muted">علّم اليوم بعد ما تنفذ مهمة محتوى فعلية.</small></div><strong>' + done + ' / 30</strong></div>' +
      '<div class="progress-track"><span style="width:' + (done / 30 * 100) + '%"></span></div><div class="quick-grid">' +
      days.map(day => '<button class="quick-link" data-action="toggle-challenge" data-day="' + day + '"><span class="nav-icon">' +
        (completed.includes(day) ? '✓' : String(day).padStart(2, '0')) + '</span><span><strong>اليوم ' + day + '</strong><small>' +
        (completed.includes(day) ? 'تم الإنجاز' : 'اضغط عند إتمام المهمة') + '</small></span></button>').join('') +
      '</div><div class="form-actions"><button class="btn btn-quiet btn-sm" data-action="reset-challenge">إعادة ضبط التحدي</button></div></section>';
  }

  function renderSettings() {
    return pageHead('الإعدادات والبيانات', 'تحكّم في حسابك ونسخك الاحتياطية وطريقة حفظ مساحة العمل.', 'إدارة مساحتك') +
      '<div class="content-layout"><section class="panel"><div class="panel-head"><h2>الحساب والمزامنة</h2><small>اختياري</small></div>' +
      '<div class="metric-highlight"><div><span class="muted" style="font-size:9px">حالة الحساب</span><strong id="accountName" style="display:block;font-size:13px">غير مسجل الدخول</strong></div><span class="tag">Supabase</span></div>' +
      '<p id="syncStatus" class="form-note">بياناتك محفوظة على هذا الجهاز. سجّل الدخول للمزامنة.</p><div class="divider"></div>' +
      '<form data-form="login"><div class="panel-head"><h3>تسجيل الدخول</h3></div><div class="field"><label for="loginUsername">اسم المستخدم</label><input id="loginUsername" class="control" autocomplete="username" autocapitalize="none" placeholder="اسم المستخدم أو البريد القديم"></div>' +
      '<div class="field" style="margin-top:10px"><label for="loginPassword">كلمة المرور</label><input id="loginPassword" class="control" type="password" autocomplete="current-password" placeholder="كلمة المرور"></div>' +
      '<div class="form-actions"><button class="btn btn-primary" type="submit">تسجيل الدخول</button></div></form><div class="divider"></div>' +
      '<form data-form="signup"><div class="panel-head"><h3>إنشاء حساب جديد</h3></div><div class="field"><label for="signupUsername">اسم المستخدم</label><input id="signupUsername" class="control" maxlength="24" autocomplete="username" autocapitalize="none" placeholder="من 3 إلى 24 حرفًا أو رقمًا"></div>' +
      '<div class="field" style="margin-top:10px"><label for="signupPassword">كلمة المرور</label><input id="signupPassword" class="control" type="password" minlength="8" autocomplete="new-password" placeholder="8 أحرف على الأقل"></div>' +
      '<div class="field" style="margin-top:10px"><label for="signupConfirm">تأكيد كلمة المرور</label><input id="signupConfirm" class="control" type="password" minlength="8" autocomplete="new-password" placeholder="أعد كتابة كلمة المرور"></div>' +
      '<div class="form-actions"><button class="btn btn-primary" type="submit">إنشاء الحساب</button></div></form>' +
      '<div class="form-actions"><button class="btn btn-quiet btn-sm" id="syncNowButton" data-action="sync-now">مزامنة الآن</button><button class="btn btn-danger btn-sm" id="signOutButton" data-action="sign-out">تسجيل الخروج</button></div>' +
      '<p id="accountMessage" class="form-note" role="status" aria-live="polite"></p></section>' +
      '<section class="panel"><div class="panel-head"><h2>النسخ الاحتياطي</h2><small>بياناتك ملكك</small></div>' +
      '<p class="muted" style="font-size:10px">تقدر تصدّر أعمالك كملف JSON وتستوردها لاحقًا على جهاز تاني. المزامنة السحابية اختيارية، والنسخة الاحتياطية تفضل مهمة.</p>' +
      '<div class="form-actions"><button class="btn btn-primary" data-action="export-data">تصدير نسخة احتياطية</button><button class="btn btn-quiet" data-action="open-import">استيراد نسخة</button><input id="importFile" type="file" accept="application/json,.json" class="visually-hidden"></div>' +
      '<div class="divider"></div><div class="panel-head"><h3>إحصاء مساحة العمل</h3></div><div class="record-list">' +
      settingRow('الأفكار المحفوظة', records('ideas').length) + settingRow('حزم المحتوى', records('packs').length) +
      settingRow('مشاريع الإنتاج', records('productionProjects').length) + settingRow('مواعيد النشر', records('posts').length) +
      settingRow('سجلات الأداء', records('metrics').length) + '</div>' +
      '<p class="form-note">لا تضع كلمات المرور أو مفاتيح الخدمات السرية في ملفات النسخ الاحتياطي.</p></section></div>';
  }

  function settingRow(label, value) {
    return '<div class="record-card"><div><h3>' + escapeHtml(label) + '</h3></div><strong>' + escapeHtml(value) + '</strong></div>';
  }

  function renderView(view) {
    const root = $('viewRoot');
    if (!root) return;
    const renderers = {
      home: renderHome,
      ideas: renderIdeas,
      script: renderScript,
      studio: renderStudio,
      production: renderProduction,
      repurpose: renderRepurpose,
      titles: renderTitles,
      seo: renderSeo,
      calendar: renderCalendar,
      analytics: renderAnalytics,
      challenge: renderChallenge,
      settings: renderSettings
    };
    root.innerHTML = (renderers[view] || renderHome)();
    const title = $('pageTitle');
    if (title) title.textContent = viewLabels[view] || viewLabels.home;
    document.title = (viewLabels[view] || viewLabels.home) + ' | انطلاقتك';
    document.querySelectorAll('[data-view]').forEach(button => {
      button.classList.toggle('active', button.dataset.view === view);
      if (button.classList.contains('mobile-nav-item')) button.setAttribute('aria-current', button.dataset.view === view ? 'page' : 'false');
    });
    updateStatus();
  }

  function go(view) {
    if (!viewLabels[view]) view = 'home';
    currentView = view;
    renderView(view);
    if (menuOpen) closeMenu();
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  function closeMenu() {
    menuOpen = false;
    const sidebar = $('appSidebar');
    const backdrop = $('sidebarBackdrop');
    if (sidebar) sidebar.classList.remove('is-open');
    if (backdrop) backdrop.classList.remove('show');
  }

  function openMenu() {
    menuOpen = true;
    const sidebar = $('appSidebar');
    const backdrop = $('sidebarBackdrop');
    if (sidebar) sidebar.classList.add('is-open');
    if (backdrop) backdrop.classList.add('show');
  }

  function value(id) {
    const node = $(id);
    return node ? String(node.value || '').trim() : '';
  }

  function setOutput(key, text) {
    state.lastAiResults = state.lastAiResults || {};
    state.lastAiResults[key] = String(text || '');
    saveLocal(true);
    const node = $('output-' + key);
    if (node) {
      node.classList.toggle('placeholder', !text);
      node.textContent = text || 'لم تصل نتيجة.';
      const panel = node.parentElement;
      const toolbar = panel && panel.querySelector('.ai-toolbar');
      if (text && !toolbar) {
        const actions = document.createElement('div');
        actions.className = 'ai-toolbar';
        actions.innerHTML = '<button class="btn btn-quiet btn-sm" data-action="copy-output" data-key="' + escapeHtml(key) + '">نسخ النتيجة</button>';
        node.insertAdjacentElement('afterend', actions);
      }
    }
  }

  async function loadSupabaseSdk() {
    if (window.supabase && window.supabase.createClient) return window.supabase;
    if (authSdkPromise) return authSdkPromise;
    authSdkPromise = (async () => {
      const sources = [
        'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/dist/umd/supabase.js',
        'https://unpkg.com/@supabase/supabase-js@2/dist/umd/supabase.js'
      ];
      let lastError = null;
      for (const src of sources) {
        try {
          await new Promise((resolve, reject) => {
            const script = document.createElement('script');
            const timeout = setTimeout(() => { script.remove(); reject(new Error('انتهت مهلة تحميل خدمة الحسابات.')); }, 10000);
            script.src = src;
            script.async = true;
            script.onload = () => {
              clearTimeout(timeout);
              if (window.supabase && window.supabase.createClient) resolve();
              else reject(new Error('مكتبة الحسابات لم تكتمل.'));
            };
            script.onerror = () => { clearTimeout(timeout); script.remove(); reject(new Error('تعذر الوصول إلى مكتبة الحسابات.')); };
            document.head.appendChild(script);
          });
          return window.supabase;
        } catch (error) {
          lastError = error;
        }
      }
      throw lastError || new Error('تعذر تحميل خدمة الحسابات.');
    })();
    try { return await authSdkPromise; } finally { authSdkPromise = null; }
  }

  function setAccountMessage(message, isError) {
    const node = $('accountMessage');
    if (node) {
      node.textContent = message;
      node.style.color = isError ? '#ff9b9b' : 'var(--muted)';
    }
    if (message) showToast(message);
  }

  function normalizeUsername(input) {
    const username = String(input || '').normalize('NFKC').trim().toLowerCase();
    const length = Array.from(username).length;
    if (length < 3 || length > 24 ||
        !/^[\p{L}\p{N}][\p{L}\p{N}._-]{1,22}[\p{L}\p{N}]$/u.test(username) ||
        /[._-]{2}/u.test(username)) {
      throw new Error('اسم المستخدم لازم يكون من 3 إلى 24 حرفًا أو رقمًا، ومن غير رموز متتالية.');
    }
    return username;
  }

  async function usernameToEmail(input) {
    const username = normalizeUsername(input);
    if (!window.crypto || !window.crypto.subtle) throw new Error('المتصفح لا يدعم إنشاء الحساب. حدّث المتصفح ثم حاول.');
    const bytes = new TextEncoder().encode('entelaqtak.username.v1:' + username);
    const digest = await window.crypto.subtle.digest('SHA-256', bytes);
    const token = Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('').slice(0, 40);
    return { username: username, email: 'u' + token + '@accounts.entelaqtak.invalid' };
  }

  async function connectAuth() {
    if (sbClient) return sbClient;
    if (!CONFIG.url || !CONFIG.publishableKey) throw new Error('إعداد الاتصال بالحسابات غير مكتمل.');
    const sdk = await loadSupabaseSdk();
    sbClient = sdk.createClient(CONFIG.url, CONFIG.publishableKey, {
      auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true }
    });
    const result = await sbClient.auth.getSession();
    if (result.error) throw result.error;
    currentUser = result.data && result.data.session ? result.data.session.user : null;
    sbClient.auth.onAuthStateChange((_event, session) => {
      setTimeout(async () => {
        const previous = currentUser && currentUser.id;
        const nextUser = session && session.user ? session.user : null;
        if (previous && (!nextUser || nextUser.id !== previous)) {
          writeWorkspaceCache(accountCacheKey(previous), state);
        }
        currentUser = nextUser;
        if (currentUser && currentUser.id !== previous) {
          try { await loadCloudWorkspace(); } catch (error) { setAccountMessage(error.message, true); }
        } else if (!currentUser && previous) {
          restoreGuestWorkspace();
        }
        updateStatus();
        if (currentView === 'settings') renderView('settings');
      }, 0);
    });
    if (currentUser) await loadCloudWorkspace();
    updateStatus();
    return sbClient;
  }

  async function loadCloudWorkspace() {
    if (!sbClient || !currentUser) return;
    const userId = currentUser.id;
    const existingOwner = localStorage.getItem(OWNER_KEY);
    const accountCache = readAccountCache(userId);
    if (existingOwner && existingOwner !== userId) {
      state = accountCache || normalizeState(null);
    } else if (!existingOwner && hasWorkspaceData(state)) {
      // Never silently copy an anonymous device workspace into a signed-in account.
      writeWorkspaceCache(GUEST_CACHE_KEY, state);
      state = accountCache || normalizeState(null);
    } else if (!hasWorkspaceData(state) && accountCache) {
      state = accountCache;
    }
    const localCopy = JSON.parse(JSON.stringify(state));
    const result = await sbClient.from('user_workspaces').select('data').eq('user_id', userId).maybeSingle();
    if (result.error) throw result.error;
    const remote = result.data && isObject(result.data.data) ? result.data.data : null;
    state = normalizeState(remote ? mergeWorkspace(localCopy, remote) : localCopy);
    localStorage.setItem(OWNER_KEY, userId);
    saveLocal(false);
    const write = await sbClient.from('user_workspaces').upsert({
      user_id: userId,
      data: state,
      updated_at: new Date().toISOString()
    }, { onConflict: 'user_id' });
    if (write.error) throw write.error;
    updateStatus();
    if (currentView === 'settings') renderView('settings');
  }

  async function saveCloudWorkspace() {
    if (!sbClient || !currentUser) return;
    if (cloudSaving) {
      cloudSavePending = true;
      return;
    }
    const owner = localStorage.getItem(OWNER_KEY);
    if (owner && owner !== currentUser.id) return;
    cloudSaving = true;
    try {
      const result = await sbClient.from('user_workspaces').upsert({
        user_id: currentUser.id,
        data: state,
        updated_at: new Date().toISOString()
      }, { onConflict: 'user_id' });
      if (result.error) throw result.error;
      updateStatus();
    } catch (error) {
      console.warn('Cloud save failed:', error);
      setAccountMessage('تعذر حفظ النسخة السحابية. بياناتك المحلية ما زالت محفوظة.', true);
    } finally {
      cloudSaving = false;
      if (cloudSavePending) {
        cloudSavePending = false;
        queueCloudSave();
      }
    }
  }

  async function signIn(username, password) {
    const client = await connectAuth();
    if (!username || !password) throw new Error('اكتب اسم المستخدم وكلمة المرور.');
    const email = username.includes('@') ? username.trim() : (await usernameToEmail(username)).email;
    const result = await client.auth.signInWithPassword({ email: email, password: password });
    if (result.error) throw new Error('اسم المستخدم أو كلمة المرور غير صحيحة.');
    currentUser = result.data.user || (result.data.session && result.data.session.user) || null;
    await loadCloudWorkspace();
    setAccountMessage('تم تسجيل الدخول ومزامنة مساحة عملك.');
  }

  async function signUp(username, password, confirm) {
    const client = await connectAuth();
    if (password.length < 8 || password.length > 128) throw new Error('كلمة المرور لازم تكون من 8 إلى 128 حرفًا.');
    if (password !== confirm) throw new Error('كلمتا المرور غير متطابقتين.');
    const account = await usernameToEmail(username);
    const response = await fetch(CONFIG.url.replace(/\/$/, '') + '/functions/v1/username-signup', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'apikey': CONFIG.publishableKey },
      body: JSON.stringify({ username: account.username, password: password })
    });
    const result = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(result.error || 'تعذر إنشاء الحساب.');
    const login = await client.auth.signInWithPassword({ email: account.email, password: password });
    if (login.error) throw new Error('تم إنشاء الحساب، لكن تعذر تسجيل الدخول تلقائيًا. جرّب تسجيل الدخول.');
    currentUser = login.data.user || (login.data.session && login.data.session.user) || null;
    await loadCloudWorkspace();
    setAccountMessage('تم إنشاء الحساب وحفظ مساحة عملك السحابية.');
  }

  async function callAI(tool, payload) {
    const headers = { 'Content-Type': 'application/json', 'apikey': CONFIG.publishableKey };
    if (sbClient && currentUser) {
      try {
        const session = await sbClient.auth.getSession();
        if (session.data && session.data.session && session.data.session.access_token) {
          headers.Authorization = 'Bearer ' + session.data.session.access_token;
        }
      } catch (error) {
        console.warn('AI request without account token:', error);
      }
    }
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 65000);
    try {
      const response = await fetch(CONFIG.url.replace(/\/$/, '') + '/functions/v1/ai-assistant', {
        method: 'POST',
        headers: headers,
        body: JSON.stringify({ tool: tool, payload: payload }),
        signal: controller.signal
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || 'تعذر الاتصال بمساعد المحتوى.');
      if (typeof data.text !== 'string' || !data.text.trim()) throw new Error('لم تصل نتيجة من المساعد الذكي.');
      return data.text;
    } catch (error) {
      if (error.name === 'AbortError') throw new Error('استغرق التوليد وقتًا أطول من اللازم. حاول مرة أخرى.');
      throw error;
    } finally {
      clearTimeout(timer);
    }
  }

  async function runAI(action, tool, payload, outputKey) {
    const button = document.querySelector('[data-action="' + action + '"]');
    const oldText = button ? button.textContent : '';
    if (button) {
      button.disabled = true;
      button.textContent = 'جاري العمل...';
    }
    try {
      const text = await callAI(tool, payload);
      setOutput(outputKey, text);
      showToast('اكتمل التوليد. راجع النتيجة قبل استخدامها.');
      return text;
    } catch (error) {
      showToast(error.message || 'تعذر استخدام المساعد الذكي.');
      setAccountMessage(error.message || 'تعذر استخدام المساعد الذكي.', true);
      return '';
    } finally {
      if (button) {
        button.disabled = false;
        button.textContent = oldText;
      }
    }
  }

  async function generateIdeas() {
    const topic = value('ideaTopic');
    if (!topic) return showToast('اكتب المجال أو الموضوع الأول.');
    const text = await runAI('generate-ideas', 'ideas', {
      topic: topic,
      niche: topic,
      platform: value('ideaPlatform'),
      audience: value('ideaAudience'),
      angle: value('ideaAngle')
    }, 'ideas');
    if (text) {
      state.lastAiResults.ideas = text;
      saveLocal(true);
    }
  }

  async function generateScript() {
    const topic = value('scriptTopic');
    if (!topic) return showToast('اكتب موضوع الفيديو الأول.');
    const text = await runAI('generate-script', 'script', {
      topic: topic,
      platform: value('scriptPlatform'),
      duration: value('scriptDuration'),
      tone: value('scriptTone'),
      avoid: value('scriptAvoid')
    }, 'script');
    if (text) saveLocal(true);
  }

  async function generatePack() {
    const topic = value('packTopic');
    if (!topic) return showToast('اكتب موضوع المحتوى الأول.');
    const text = await runAI('generate-pack', 'content_pack', {
      topic: topic,
      niche: value('packNiche'),
      platform: value('packPlatform'),
      audience: value('packAudience'),
      duration: value('packDuration'),
      avoid: value('packNotes'),
      tone: 'عامية مصرية بيضاء'
    }, 'pack');
    if (text) {
      latestPack = { topic: topic, niche: value('packNiche'), platform: value('packPlatform'), audience: value('packAudience'), script: text, createdAt: new Date().toISOString() };
      saveLocal(true);
    }
  }

  function addIdea() {
    const title = value('ideaTopic');
    if (!title) return showToast('اكتب الفكرة الأول.');
    state.ideas.push({
      id: makeId(),
      title: title,
      niche: title,
      platform: value('ideaPlatform'),
      audience: value('ideaAudience'),
      angle: value('ideaAngle'),
      createdAt: new Date().toISOString()
    });
    saveLocal(true);
    go('ideas');
    showToast('اتحفظت الفكرة في مكتبتك.');
  }

  function saveScript() {
    const text = state.lastAiResults && state.lastAiResults.script;
    if (!text) return showToast('ولّد السكريبت الأول قبل الحفظ.');
    state.packs.push({
      id: makeId(),
      topic: value('scriptTopic') || 'سكريبت جديد',
      platform: value('scriptPlatform') || 'YouTube',
      script: text,
      createdAt: new Date().toISOString(),
      duration: value('scriptDuration')
    });
    saveLocal(true);
    showToast('اتحفظ السكريبت ضمن حزم المحتوى.');
  }

  function savePack() {
    if (!latestPack && !(state.lastAiResults && state.lastAiResults.pack)) return showToast('ولّد الحزمة الأول قبل الحفظ.');
    const pack = Object.assign({ id: makeId(), createdAt: new Date().toISOString() }, latestPack || {});
    if (!pack.script) pack.script = state.lastAiResults.pack;
    if (!pack.topic) pack.topic = value('packTopic') || 'حزمة محتوى';
    if (!pack.platform) pack.platform = value('packPlatform') || 'YouTube';
    state.packs.push(pack);
    saveLocal(true);
    go('studio');
    showToast('اتحفظت الحزمة في مكتبتك.');
  }

  function addProduction(form) {
    const item = {
      id: makeId(),
      title: value('projectTitle'),
      topic: value('projectTitle'),
      kind: 'production_project',
      stage: 'brief',
      platform: value('projectPlatform'),
      due: value('projectDue'),
      brief: value('projectBrief'),
      status: 'قيد التنفيذ',
      createdAt: new Date().toISOString()
    };
    if (!item.title) return showToast('اكتب اسم المشروع الأول.');
    state.productionProjects.push(item);
    saveLocal(true);
    renderView('production');
    showToast('اتعمل المشروع بنجاح.');
  }

  function addPost() {
    const item = {
      id: makeId(),
      title: value('postTitle'),
      platform: value('postPlatform'),
      date: value('postDate'),
      status: value('postStatus') || 'plan'
    };
    if (!item.title || !item.date) return showToast('اكتب عنوان المحتوى وتاريخ النشر.');
    state.posts.push(item);
    saveLocal(true);
    renderView('calendar');
    showToast('اتضاف الموعد لتقويمك.');
  }

  function addMetric() {
    const item = {
      id: makeId(),
      title: value('metricTitle'),
      date: value('metricDate') || today(),
      views: Math.max(0, Number(value('metricViews')) || 0),
      likes: Math.max(0, Number(value('metricLikes')) || 0),
      comments: Math.max(0, Number(value('metricComments')) || 0)
    };
    if (!item.title) return showToast('اكتب اسم الفيديو.');
    state.metrics.push(item);
    saveLocal(true);
    renderView('analytics');
    showToast('اتحفظت أرقام الأداء.');
  }

  function deleteRecord(type, id) {
    const allowed = ['ideas', 'packs', 'productionProjects', 'posts', 'metrics'];
    if (!allowed.includes(type)) return;
    state[type] = records(type).filter(item => String(item.id) !== String(id));
    saveLocal(true);
    renderView(currentView);
    showToast('اتحذف العنصر.');
  }

  function downloadFile(filename, text, mime) {
    const blob = new Blob([text], { type: mime || 'application/octet-stream' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1200);
  }

  function exportData() {
    const payload = JSON.stringify({ app: 'Entelaqtak', schemaVersion: 5, exportedAt: new Date().toISOString(), data: state }, null, 2);
    downloadFile('entelaqtak-backup-' + today() + '.json', payload, 'application/json;charset=utf-8');
    showToast('بدأ تحميل النسخة الاحتياطية.');
  }

  function exportMetrics() {
    const rows = [['title', 'date', 'views', 'likes', 'comments']];
    records('metrics').forEach(item => rows.push([item.title, item.date, item.views, item.likes, item.comments]));
    const csv = '\uFEFF' + rows.map(row => row.map(value => '"' + String(value == null ? '' : value).replace(/"/g, '""') + '"').join(',')).join('\r\n');
    downloadFile('entelaqtak-analytics-' + today() + '.csv', csv, 'text/csv;charset=utf-8');
  }

  function importData(file) {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const parsed = JSON.parse(String(reader.result || '{}'));
        const incoming = isObject(parsed.data) ? parsed.data : parsed;
        if (!isObject(incoming)) throw new Error('الملف لا يحتوي على نسخة صالحة.');
        const safeState = normalizeState(incoming);
        if (!confirm('استيراد النسخة هيستبدل بيانات مساحة العمل الحالية على هذا الجهاز. هل تريد المتابعة؟')) return;
        state = safeState;
        saveLocal(true);
        renderView(currentView);
        showToast('تم استيراد النسخة الاحتياطية.');
      } catch (error) {
        showToast(error.message || 'ملف النسخة الاحتياطية غير صالح.');
      }
    };
    reader.onerror = () => showToast('تعذر قراءة الملف.');
    reader.readAsText(file);
  }

  async function generateRepurpose() {
    const source = value('repurposeSource');
    if (!source) return showToast('الصق المحتوى الأصلي الأول.');
    await runAI('generate-repurpose', 'repurpose', {
      source: source,
      content: source,
      target: value('repurposeTarget'),
      platform: value('repurposeTarget')
    }, 'repurpose');
  }

  async function generateTitles() {
    const topic = value('titlesTopic');
    if (!topic) return showToast('اكتب ملخص الفيديو الأول.');
    await runAI('generate-titles', 'titles', { topic: topic, platform: value('titlesPlatform') }, 'titles');
  }

  async function generateSeo() {
    const topic = value('seoTopic');
    if (!topic) return showToast('اكتب موضوع المحتوى الأول.');
    await runAI('generate-seo', 'seo', { topic: topic, platform: value('seoPlatform') }, 'seo');
  }

  async function toggleChallenge(day) {
    const number = Number(day);
    if (!Number.isInteger(number) || number < 1 || number > 30) return;
    const list = state.challenge.completed;
    state.challenge.completed = list.includes(number) ? list.filter(value => value !== number) : list.concat(number).sort((a, b) => a - b);
    saveLocal(true);
    renderView('challenge');
  }

  function handleForm(form) {
    const kind = form.dataset.form;
    if (kind === 'production') addProduction(form);
    else if (kind === 'post') addPost();
    else if (kind === 'metric') addMetric();
    else if (kind === 'login') {
      signIn(value('loginUsername'), value('loginPassword')).catch(error => setAccountMessage(error.message, true));
    } else if (kind === 'signup') {
      signUp(value('signupUsername'), value('signupPassword'), value('signupConfirm')).catch(error => setAccountMessage(error.message, true));
    }
  }

  function handleAction(button) {
    const action = button.dataset.action;
    if (action === 'menu') openMenu();
    else if (action === 'close-menu') closeMenu();
    else if (action === 'generate-ideas') generateIdeas();
    else if (action === 'save-idea') addIdea();
    else if (action === 'generate-script') generateScript();
    else if (action === 'save-script') saveScript();
    else if (action === 'generate-pack') generatePack();
    else if (action === 'save-pack') savePack();
    else if (action === 'generate-repurpose') generateRepurpose();
    else if (action === 'generate-titles') generateTitles();
    else if (action === 'generate-seo') generateSeo();
    else if (action === 'delete-record') deleteRecord(button.dataset.type, button.dataset.id);
    else if (action === 'toggle-challenge') toggleChallenge(button.dataset.day);
    else if (action === 'reset-challenge') {
      if (confirm('هل تريد إعادة ضبط تحدي الثلاثين يوم؟')) {
        state.challenge.completed = [];
        saveLocal(true);
        renderView('challenge');
      }
    } else if (action === 'export-data') exportData();
    else if (action === 'export-metrics') exportMetrics();
    else if (action === 'open-import') $('importFile').click();
    else if (action === 'sync-now') {
      connectAuth().then(() => currentUser ? loadCloudWorkspace() : setAccountMessage('سجّل الدخول أولًا لتفعيل المزامنة.', true))
        .then(() => showToast('اكتملت المزامنة.')).catch(error => setAccountMessage(error.message, true));
    } else if (action === 'sign-out') {
      if (!sbClient || !currentUser) return showToast('مفيش حساب متصل حاليًا.');
      sbClient.auth.signOut().then(result => {
        if (result.error) throw result.error;
        const signedOutUser = currentUser;
        if (signedOutUser) writeWorkspaceCache(accountCacheKey(signedOutUser.id), state);
        currentUser = null;
        clearTimeout(cloudSaveTimer);
        cloudSavePending = false;
        restoreGuestWorkspace();
        updateStatus();
        setAccountMessage('تم تسجيل الخروج. بيانات الحساب محفوظة في نسخته المحلية، وبيانات الزائر منفصلة.');
        renderView('settings');
      }).catch(error => setAccountMessage(error.message, true));
    } else if (action === 'copy-output') {
      const text = state.lastAiResults && state.lastAiResults[button.dataset.key];
      if (!text) return showToast('مفيش نتيجة للنسخ.');
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(text).then(() => showToast('تم نسخ النتيجة.')).catch(() => fallbackCopy(text));
      } else fallbackCopy(text);
    }
  }

  function fallbackCopy(text) {
    const area = document.createElement('textarea');
    area.value = text;
    document.body.appendChild(area);
    area.select();
    try { document.execCommand('copy'); showToast('تم نسخ النتيجة.'); }
    catch (_) { showToast('تعذر النسخ تلقائيًا.'); }
    area.remove();
  }

  document.addEventListener('click', event => {
    const viewButton = event.target.closest('[data-view]');
    if (viewButton) {
      event.preventDefault();
      go(viewButton.dataset.view);
      return;
    }
    const actionButton = event.target.closest('[data-action]');
    if (actionButton) {
      event.preventDefault();
      handleAction(actionButton);
    }
  });

  document.addEventListener('submit', event => {
    const form = event.target.closest('form[data-form]');
    if (!form) return;
    event.preventDefault();
    handleForm(form);
  });

  document.addEventListener('change', event => {
    if (event.target && event.target.id === 'importFile') {
      const file = event.target.files && event.target.files[0];
      importData(file);
      event.target.value = '';
    }
  });

  document.addEventListener('keydown', event => {
    if (event.key === 'Escape') closeMenu();
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
      event.preventDefault();
      go('ideas');
      const input = $('ideaTopic');
      if (input) input.focus();
    }
  });

  if ($('menuButton')) $('menuButton').addEventListener('click', openMenu);
  if ($('sidebarBackdrop')) $('sidebarBackdrop').addEventListener('click', closeMenu);

  window.addEventListener('online', () => showToast('عاد الاتصال بالإنترنت.'));
  window.addEventListener('offline', () => showToast('أنت غير متصل. الحفظ المحلي ما زال يعمل.'));

  renderView('home');
  connectAuth().catch(error => {
    console.warn('Account service is not ready:', error);
    updateStatus();
  });
})();