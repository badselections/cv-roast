/* CV Roast — read the CV, hide personal info, ask the manager (AI), fall back to rules. */
(function () {
  'use strict';

  /* ---------- 1. read text from the file ---------- */
  function b64ToBytes(b) { const bin = atob(b), u = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i); return u; }

  async function pdfText(file) {
    const lib = await import(new URL('lib/pdf.min.js', location.href).href);
    lib.GlobalWorkerOptions.workerSrc = new URL('lib/pdf.worker.min.js', location.href).href;
    const doc = await lib.getDocument({ data: new Uint8Array(await file.arrayBuffer()) }).promise;
    let out = '';
    for (let p = 1; p <= Math.min(doc.numPages, 4); p++) {
      const page = await doc.getPage(p), tc = await page.getTextContent();
      let lastY = null;
      for (const it of tc.items) {
        const y = it.transform ? Math.round(it.transform[5]) : lastY;
        if (lastY !== null && y !== lastY) out += '\n'; else if (out && !out.endsWith(' ')) out += ' ';
        out += it.str; lastY = y;
      }
      out += '\n\n';
    }
    return { text: out, pages: doc.numPages };
  }

  let ocrWorker = null;
  async function imageText(file) {
    if (!window.Tesseract) await new Promise((res, rej) => { const s = document.createElement('script'); s.src = 'ocr/tesseract.min.js'; s.onload = res; s.onerror = rej; document.head.appendChild(s); });
    const base = new URL('ocr/', location.href).href;
    if (!ocrWorker) {
      const lang = async c => { const r = await fetch(base + c + '.traineddata.gz.b64.txt'); if (!r.ok) throw new Error('lang'); return { code: c, data: b64ToBytes((await r.text()).trim()) }; };
      const langs = await Promise.all([lang('eng'), lang('ara')]);
      ocrWorker = await Tesseract.createWorker(langs, 1, { workerPath: base + 'worker.min.js', corePath: base, workerBlobURL: false, cacheMethod: 'none' });
    }
    const img = await new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = URL.createObjectURL(file); });
    const c = document.createElement('canvas'), k = Math.min(1, 2000 / img.naturalWidth);
    c.width = img.naturalWidth * k; c.height = img.naturalHeight * k;
    const g = c.getContext('2d'); g.filter = 'grayscale(1) contrast(1.25)'; g.drawImage(img, 0, 0, c.width, c.height);
    const r = await Promise.race([ocrWorker.recognize(c), new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), 45000))]);
    return { text: (r.data && r.data.text) || '', pages: 1 };
  }

  function readCV(file) {
    const isPdf = file.type === 'application/pdf' || /\.pdf$/i.test(file.name);
    return isPdf ? pdfText(file) : imageText(file);
  }

  /* ---------- 2. hide personal info (never sent) ---------- */
  function redact(text) {
    const had = { email: /[\w.+-]+@[\w-]+\.[\w.]+/.test(text), phone: /(\+?966|00966|\b05)\d[\d\s-]{6,}/.test(text) || /\+?\d[\d\s().-]{8,}\d/.test(text) };
    let t = text
      .replace(/[\w.+-]+@[\w-]+\.[\w.]+/g, '[email]')
      .replace(/https?:\/\/\S+|www\.\S+|linkedin\.com\/\S+/gi, '[link]')
      .replace(/\+?\d[\d\s().-]{8,}\d/g, '[number]');
    const lines = t.split('\n');
    const out = [];
    let nameDone = false;
    for (const line of lines) {
      const l = line.trim();
      if (!l) { out.push(''); continue; }
      if (/^(name|full name|address|location|nationality|date of birth|dob|id|iqama|الاسم|العنوان|الجنسية|تاريخ الميلاد|الهوية|رقم الهوية|السكن|الحالة الاجتماعية|marital)\b/i.test(l)) continue;
      // the first short line without digits is almost always the person's name
      if (!nameDone && l.split(/\s+/).length <= 5 && !/\d/.test(l)) { nameDone = true; continue; }
      nameDone = true;
      out.push(line);
    }
    return { clean: out.join('\n').replace(/\n{3,}/g, '\n\n').trim(), had };
  }

  /* ---------- 3. the manager (server) ---------- */
  async function askManager(clean) {
    const ctl = new AbortController(), t = setTimeout(() => ctl.abort(), 30000);
    try {
      const r = await fetch('api/roast', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text: clean }), signal: ctl.signal });
      if (!r.ok) { let d = ''; try { d = (await r.json()).detail || ''; } catch (e) {} throw new Error(('status ' + r.status + ' ' + d).trim()); }
      const j = await r.json();
      if (!j || !j.verdict) throw new Error('shape');
      return j;
    } finally { clearTimeout(t); }
  }

  /* ---------- 4. fallback rules (same shape) ---------- */
  const pick = a => a[Math.floor(Math.random() * a.length)];
  const BUZZ = ['team player', 'hard working', 'hardworking', 'hard-working', 'fast learner', 'quick learner', 'detail oriented', 'detail-oriented', 'self motivated', 'self-motivated', 'work under pressure', 'working under pressure', 'excellent communication', 'communication skills', 'problem solving', 'problem-solving', 'time management', 'leadership skills', 'العمل تحت الضغط', 'العمل ضمن فريق', 'العمل الجماعي', 'سريع التعلم', 'مهارات التواصل', 'إدارة الوقت', 'ادارة الوقت', 'مجتهد', 'طموح', 'شغوف'];
  const OFFICE = ['microsoft office', 'ms office', 'ms word', 'microsoft word', 'word', 'excel', 'powerpoint', 'power point', 'internet', 'email', 'اكسل', 'إكسل', 'وورد', 'بوربوينت', 'الإنترنت', 'الانترنت', 'الحاسب الآلي', 'الحاسب الالي'];
  const SKILLS = ['python', 'java', 'javascript', 'typescript', 'sql', 'react', 'node', 'html', 'css', 'figma', 'photoshop', 'illustrator', 'autocad', 'revit', 'sap', 'oracle', 'power bi', 'tableau', 'matlab', 'c++', 'c#', 'aws', 'azure', 'docker', 'git', 'swift', 'kotlin', 'flutter', 'ifrs', 'cpa', 'pmp', 'cma', 'ccna', 'seo', 'google ads', 'premiere', 'after effects', 'فوتوشوب', 'اوتوكاد', 'أوتوكاد'];
  const EDU = /\b(bachelor|master|phd|diploma|university|college|b\.?sc|m\.?sc|mba)\b|بكالوريوس|ماجستير|دكتوراه|دبلوم|جامعة|كلية/i;
  const ACH = /\d+\s?%|\b(increased|reduced|improved|led|managed|launched|achieved|delivered|saved|grew|built)\b|حققت|رفعت|خفضت|قدت|أدرت|اطلقت|أطلقت|طورت/i;

  function findAll(text, list) {
    const low = text.toLowerCase(), hits = [];
    for (const w of list) {
      const re = new RegExp('(^|[^\\p{L}])' + w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '(?=$|[^\\p{L}])', 'iu');
      const m = low.match(re);
      if (m) { const i = m.index + m[1].length; hits.push(text.substr(i, w.length)); }
    }
    return hits;
  }

  function firstWords(text, n) {
    const line = text.split('\n').map(l => l.trim()).find(l => l && !/\[(email|number|link)\]/.test(l)) || '';
    return line.split(/\s+/).slice(0, n).join(' ') || '(ولا شي)';
  }

  function years(text) {
    const now = new Date().getFullYear(), spans = [];
    const re = /\b((?:19|20)\d{2})\s*(?:-|–|—|to|until|till|إلى|الى|حتى)\s*((?:19|20)\d{2}|present|current|now|today|الآن|الان|حاليا|حالياً|حتى الآن)/gi;
    let m;
    while ((m = re.exec(text))) {
      const a = +m[1], b = /^\d/.test(m[2]) ? +m[2] : now;
      if (b >= a && b - a < 45) spans.push(b - a || 0.5);
    }
    const said = text.match(/(\d{1,2})\+?\s*(?:years|yrs|سنوات|سنة|عام|أعوام)/i);
    const total = spans.reduce((s, x) => s + x, 0);
    return { total: Math.max(total, said ? +said[1] : 0), jobs: spans.length };
  }

  function rules(clean, raw, pages) {
    const words = clean.split(/\s+/).filter(w => /[\p{L}\d]/u.test(w)).length;
    if (words < 25) {
      return {
        verdict: 'trash', source: 'rules',
        headline: pick(['ورقة بيضاء؟ حتى الطابعة استحت تطبعها', 'رفعت لي ورقة فاضية وتبي وظيفة؟ ما شاء الله على الثقة', 'السيرة هذي أنظف من مستقبلك المهني']),
        roasts: [
          { quote: firstWords(clean, 6), line: 'هذا كل اللي عندك؟ رسالة "تم" في واتساب أطول منها' },
          { quote: '(ولا شي)', line: 'دورت على الخبرة، دورت على المهارات، لقيت بس الهواء' },
          { quote: '(ولا شي)', line: 'المدير لبس نظارته عشان يقرا، وطلع ما فيه شي يقراه' }
        ],
        praise: 'على الأقل ما فيها أخطاء إملائية… لأنها فاضية',
        tip: 'اكتب خبراتك ومهاراتك وإنجازاتك بالأرقام، وبعدها تعال نتفاهم'
      };
    }
    const buzz = findAll(clean, BUZZ), office = findAll(clean, OFFICE), skills = findAll(clean, SKILLS);
    const y = years(clean), edu = EDU.test(clean), ach = ACH.test(clean);
    let score = 0;
    if (y.total >= 2) score += 2; else if (y.total >= 1) score += 1;
    if (edu) score += 1;
    if (skills.length >= 3) score += 1;
    if (ach) score += 1;
    if (buzz.length >= 3) score -= 1;
    if (words < 50) score -= 2;
    if (words > 1100 || pages > 3) score -= 1;
    const verdict = score >= 3 ? 'stamp' : 'trash';

    const roasts = [];
    const add = (quote, line) => { if (roasts.length < 5 && !roasts.some(r => r.quote === quote)) roasts.push({ quote, line }); };
    const buzzLines = ['كل سيرة بالسعودية فيها هالجملة، وش الجديد يعني؟', 'جملة محفوظة من قوقل، المدير قراها ألف مرة اليوم', 'حلو، بس وين الدليل؟ الكلام ببلاش'].sort(() => Math.random() - .5);
    buzz.slice(0, 2).forEach((b, i) => add(b, /pressure|ضغط/i.test(b) ? 'إذا كلنا نشتغل تحت الضغط، مين اللي مرتاح بالشركة؟' : buzzLines[i]));
    const ex = office.find(o => /excel|اكسل|إكسل/i.test(o)), wd = office.find(o => /word|وورد|office/i.test(o));
    if (ex) add(ex, pick(['Excel؟ متأكد ولا بس تعرف تجمع عمودين؟', 'كاتب Excel وأتحداك تسوي VLOOKUP بدون يوتيوب']));
    if (wd) add(wd, pick(['يعني تعرف تكتب؟ مبروك، أخيرًا', 'Microsoft Office في 2026؟ حط معها "أعرف أشغّل الكمبيوتر" بعد']));
    if (y.jobs >= 4 && y.total / y.jobs < 1.3) add('(تنقّلك بين الوظائف)', 'تنقلت أكثر من مسافر ترانزيت، كل سنة في شركة؟');
    if (!y.total) add('(الخبرة)', 'دورت على الخبرة وما لقيتها، ناوي تتعلم على حسابنا؟');
    if (words > 1100 || pages > 3) add('(طول السيرة)', 'هذي سيرة ولا رواية؟ المدير عنده دوام يا شيخ');
    if (words < 50) add(firstWords(clean, 5), 'السيرة أقصر من رسالة واتساب، وين باقي حياتك؟');
    if (!ach) add('(الإنجازات)', 'ولا رقم ولا إنجاز، كأنك كنت تداوم وتروح بس');
    if (roasts.length < 3) add(skills[0] || firstWords(clean, 4), pick(['حلوة، بس كلنا عندنا قوقل', 'تمام، والمدير وش يستفيد من هالمعلومة؟']));
    for (const [q, l] of [['(الترتيب)', 'الترتيب يبي له ترتيب'], ['(التنسيق)', 'الخط والتنسيق يحتاجون مقابلة لحالهم'], ['(أهم شي)', 'المدير ضيّع نفسه وهو يدور على أهم شي']]) { if (roasts.length >= 3) break; add(q, l); }

    const praise = ach ? 'فيه أرقام وإنجازات واضحة، هذا اللي يبيه أي مدير'
      : skills.length >= 3 ? 'المهارات التقنية حقتك محترمة، لا تخبيها تحت الكلام العام'
      : edu ? 'الشهادة موجودة، على الأقل درست وتعبت'
      : y.total >= 1 ? 'عندك خبرة فعلية، بس تحتاج تبيّنها صح'
      : 'شجاع إنك رفعتها، هذا بحد ذاته إنجاز';
    const tip = !ach ? 'حط إنجاز واحد على الأقل بالأرقام تحت كل وظيفة'
      : buzz.length >= 2 ? 'شيل الجمل المحفوظة وحط بدالها أمثلة من شغلك الحقيقي'
      : (words > 1100 || pages > 3) ? 'اختصرها لصفحة أو صفحتين، المدير يقرا بسرعة'
      : 'رتب الأقسام: الخبرة أول، بعدها المهارات، والتعليم آخر شي';
    const headline = verdict === 'stamp'
      ? pick(['السيرة تمشي، المدير بيختمها وهو متضايق', 'مقبولة… بس لا تشوف نفسك علينا', 'أخيرًا سيرة تنقرا، ختمناها'])
      : pick(['للزبالة مع احترامي، رتبها وتعال', 'المدير قرا أول سطرين وطلب قهوة ثانية', 'هالسيرة تبي سيرة ثانية تشرحها']);
    return { verdict, headline, roasts, praise, tip, source: 'rules' };
  }

  window.CVRoast = {
    async judge(file, onStage) {
      onStage && onStage('read');
      const { text, pages } = await readCV(file);
      const { clean } = redact(text || '');
      onStage && onStage('think');
      try { return await askManager(clean); }
      catch (e) { await new Promise(r => setTimeout(r, 900)); const out = rules(clean, text, pages); out.why = String(e && e.message || e); return out; }
    },
    _redact: redact, _rules: rules
  };
})();
