/* CV Roast — read the CV, hide personal info, and let the manager judge it with rules + a library of lines. Nothing leaves the browser. */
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

  /* ---------- 3. the manager: rules + a library of lines ---------- */
  const pick = a => a[Math.floor(Math.random() * a.length)];
  const esc = w => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

  // first match of any word/phrase in the list, returned as written in the CV
  function findAll(text, list) {
    const hits = [];
    for (const w of list) {
      const re = new RegExp('(^|[^\\p{L}])(' + esc(w) + ')(?=$|[^\\p{L}])', 'iu');
      const m = text.match(re);
      if (m && !hits.some(h => h.toLowerCase() === m[2].toLowerCase())) hits.push(m[2]);
    }
    return hits;
  }
  // a short piece of the CV around a match (max n words)
  function around(text, re, n) {
    const m = text.match(re);
    if (!m) return '';
    const lineStart = text.lastIndexOf('\n', m.index) + 1;
    const end = text.indexOf('\n', m.index);
    const before = text.slice(lineStart, m.index).split(/\s+/).filter(Boolean).slice(-1);
    const after = text.slice(m.index, end === -1 ? undefined : end).split(/\s+/).filter(Boolean);
    return before.concat(after).slice(0, n).join(' ').replace(/\s+([,،])/g, '$1').replace(/^[\s(),.;:/|\-–]+|[\s(),.;:/|\-–]+$/g, '');
  }
  function firstWords(text, n) {
    const line = text.split('\n').map(l => l.trim()).find(l => l && !/\[(email|number|link)\]/.test(l)) || '';
    return line.split(/\s+/).slice(0, n).join(' ') || '(ولا شي)';
  }

  /* what we look for */
  const L = {
    pressure: ['work under pressure', 'working under pressure', 'able to work under pressure', 'العمل تحت الضغط', 'تحت الضغط'],
    team: ['team player', 'العمل ضمن فريق', 'العمل الجماعي', 'روح الفريق'],
    learner: ['fast learner', 'quick learner', 'سريع التعلم'],
    hard: ['hard working', 'hardworking', 'hard-working', 'مجتهد', 'جاد في العمل'],
    passion: ['passionate', 'passion', 'شغوف', 'شغف'],
    selfm: ['self motivated', 'self-motivated', 'motivated', 'طموح'],
    softs: ['excellent communication', 'communication skills', 'problem solving', 'problem-solving', 'time management', 'leadership skills', 'detail oriented', 'detail-oriented', 'critical thinking', 'مهارات التواصل', 'إدارة الوقت', 'ادارة الوقت', 'حل المشكلات', 'مهارات القيادة'],
    motiv: ['never give up', 'believe in success', 'positive attitude', 'sky is the limit', 'dream big', 'لا أستسلم', 'لا استسلم', 'أؤمن بالنجاح', 'طموحي عنان السماء'],
    excel: ['excel', 'اكسل', 'إكسل'],
    office: ['microsoft office', 'ms office', 'microsoft word', 'ms word', 'word', 'powerpoint', 'power point', 'وورد', 'بوربوينت', 'الأوفيس', 'الاوفيس'],
    internet: ['internet', 'windows', 'typing', 'الإنترنت', 'الانترنت', 'الحاسب الآلي', 'الحاسب الالي', 'الطباعة'],
    email: ['email', 'e-mail', 'البريد الإلكتروني'],
    social: ['snapchat', 'tiktok', 'tik tok', 'instagram', 'whatsapp', 'twitter', 'youtube', 'سناب', 'سناب شات', 'تيك توك', 'انستقرام', 'انستغرام', 'واتساب', 'تويتر', 'يوتيوب'],
    title: ['ceo', 'founder', 'co-founder', 'entrepreneur', 'visionary', 'serial entrepreneur', 'رائد أعمال', 'رائد اعمال', 'مؤسس', 'الرئيس التنفيذي'],
    sleep: ['sleeping', 'sleep', 'النوم', 'نوم'],
    games: ['playstation', 'ps5', 'ps4', 'gaming', 'video games', 'fifa', 'call of duty', 'fortnite', 'بلايستيشن', 'سوني', 'الألعاب الإلكترونية', 'قيمز'],
    football: ['watching football', 'football', 'كرة القدم', 'مشاهدة المباريات'],
    friends: ['going out with friends', 'hanging out', 'friends', 'الطلعات', 'الخروج مع الأصدقاء', 'الاستراحة'],
    shopping: ['shopping', 'التسوق'],
    travel: ['traveling', 'travelling', 'travel', 'السفر'],
    reading: ['reading', 'القراءة'],
    fluent: ['fluent', 'excellent english', 'native-like', 'بطلاقة', 'ممتاز في الإنجليزي', 'إنجليزي ممتاز'],
    refs: ['references available upon request', 'references upon request', 'available upon request', 'المراجع عند الطلب'],
    objective: ['seeking a challenging position', 'challenging position', 'reputable company', 'career objective', 'to grow my skills', 'opportunity to grow', 'الهدف الوظيفي', 'بيئة عمل محفزة', 'شركة مرموقة'],
    courses: ['course', 'courses', 'certificate of attendance', 'workshop', 'دورة', 'دورات', 'ورشة عمل', 'شهادة حضور']
  };
  const SKILLS = ['python', 'java', 'javascript', 'typescript', 'sql', 'react', 'node', 'html', 'css', 'figma', 'photoshop', 'illustrator', 'autocad', 'revit', 'sap', 'oracle', 'power bi', 'tableau', 'matlab', 'c++', 'c#', 'aws', 'azure', 'docker', 'git', 'swift', 'kotlin', 'flutter', 'ifrs', 'cpa', 'pmp', 'cma', 'socpa', 'ccna', 'seo', 'google ads', 'premiere', 'after effects', 'fusion 360', 'solidworks', 'فوتوشوب', 'اوتوكاد', 'أوتوكاد'];
  const EDU = /\b(bachelor|master|phd|diploma|university|college|b\.?sc|m\.?sc|mba)\b|بكالوريوس|ماجستير|دكتوراه|دبلوم|جامعة|كلية/i;
  const ACH = /\d+\s?%|\b(increased|reduced|improved|led|managed|launched|achieved|delivered|saved|grew|built|won)\b|حققت|رفعت|خفضت|قدت|أدرت|اطلقت|أطلقت|طورت|فزت/i;
  const LEFT = /\b(left because|quit because|resigned because|did not appreciate|didn'?t appreciate|toxic manager|bad manager)\b|تركت(ها)? بسبب|ما قدّر|ما قدر|المدير ما|مديري ما/i;

  /* the lines (each pool is picked at random) */
  const LINES = {
    pressure: ['إذا كلنا نشتغل تحت الضغط، مين اللي مرتاح بالشركة؟', 'تحت الضغط؟ أول إيميل متأخر وبتقدّم استقالتك', 'الضغط الوحيد اللي جربته ضغط زر السناب', 'كل سيرة بالمملكة تشتغل تحت الضغط، والشركات للحين تشتكي'],
    team: ['Team player؟ يعني إذا غلطت نلوم الفريق؟', 'كلنا team player لين يجي توزيع المهام', 'الفريق نفسه ما يدري إنك فيه', 'لو كل من كتبها صادق كان ما فيه مشاكل بأي شركة'],
    learner: ['سريع التعلم؟ تعلّم تكتب شي ثاني بالسيرة طيب', 'Fast learner وهالسيرة لها خمس سنين ما تغيرت', 'سريع التعلم بس بطيء التطبيق، نعرف النوع'],
    hard: ['Hard working؟ أثبتها، الكلام ببلاش', 'كل سيرة مكتوب فيها مجتهد، والدوام يبدأ الساعة 10', 'جملة محفوظة من قوقل، المدير قراها ألف مرة اليوم'],
    passion: ['شغوف بإيش بالضبط؟ الراتب؟', 'الشغف حلو، بس المدير يبي شي يقدر يقيسه', 'Passionate عن كل شي، يعني ولا شي'],
    selfm: ['Self-motivated بس تبي أحد يذكرك بالاجتماعات', 'طموح لين وين؟ عطنا رقم'],
    softs: ['مهارات تكتبها كل السير، وش يميزك أنت؟', 'المدير قرا هالكلمة 400 مرة اليوم', 'حلوة، بس وين الدليل عليها؟', 'كلمات كبيرة ولا مثال واحد يثبتها'],
    motiv: ['هذي سيرة ذاتية ولا بوست تحفيزي في لينكدإن؟', 'حكمة اليوم: احذفها', 'ما نبي حكم، نبي إنجازات', 'المدير ما جاب السيرة عشان يتحفّز'],
    excel: ['Excel؟ متأكد ولا بس تعرف تجمع عمودين؟', 'كاتب Excel وأتحداك تسوي VLOOKUP بدون يوتيوب', 'Excel مستوى: أعرف ألوّن الخلايا'],
    office: ['Microsoft Office في 2026؟ حط معها "أعرف أشغّل الكمبيوتر" بعد', 'يعني تعرف تكتب؟ مبروك، أخيرًا', 'Word؟ والله مهارة نادرة'],
    internet: ['الإنترنت مهارة؟ ليش ما كتبت "أعرف أفتح الباب" بعد', 'مهارات 2005 رجعت', 'تعرف تشغّل الكمبيوتر؟ الله يبارك'],
    email: ['Email؟ ما شاء الله، فاتح حساب جيميل', 'تعرف ترسل إيميل؟ المدير بيرسل لك الرفض عليه'],
    social: ['سناب وتيك توك مو مهارات، هذي هوايات وقت الدوام', 'مكتوبة كمهارة؟ تبي نوظفك تتابع الستوري؟', 'السوشال ميديا مو خبرة إلا إذا عندك أرقام', 'المدير ضحك هنا بصوت عالي'],
    title: ['CEO لمين بالضبط؟ لنفسك وجوالك؟', 'مؤسس ورئيس تنفيذي وموظف وحيد، ثلاث في واحد', 'رائد أعمال وتقدّم على وظيفة؟ الحساب ما ضبط', 'المسمى أكبر من الشركة نفسها'],
    sleep: ['النوم هواية؟ أجل نوظفك في قسم الأحلام', 'أصدق شي مكتوب في السيرة', 'هذي أول هواية تُمارس وقت الدوام'],
    games: ['بلايستيشن؟ نبي ساعات خبرة مو ساعات لعب', 'رانك في اللعبة أعلى من خبرتك العملية', 'المدير لاعب بعد، بس ما كتبها بالسيرة'],
    football: ['مشاهدة المباريات هواية الشعب كله', 'إذا كان فيه مباراة وقت الدوام، وين بتكون؟', 'الكورة مو هواية تميزك، ثلاثين مليون يشاركونك'],
    friends: ['الطلعات مع الربع هواية؟ أجل كلنا هواة', 'هذي مو هواية، هذي ويكند', 'حلو تحب الناس، بس المدير ما سأل'],
    shopping: ['التسوق هواية؟ قسم المشتريات يرحب فيك', 'هواية تصرف الراتب قبل ما ينزل'],
    travel: ['السفر هواية؟ والإجازة بتطلبها من أول شهر', 'كلنا نحب السفر، بس المدير يبي أحد يداوم'],
    reading: ['القراءة؟ آخر كتاب قريته وش اسمه؟', 'مكتوبة القراءة وما قريت حتى السيرة قبل ترسلها'],
    fluent: ['English fluent؟ نشوفك في المقابلة', 'بطلاقة… ولا بطلاقة قوقل ترانسليت؟', 'الطلاقة تبان في المقابلة مو في السيرة'],
    refs: ['References upon request؟ طيب نطلبها، وبعدين؟', 'كل السير فيها هالجملة وما أحد يطلبها'],
    objective: ['الهدف الوظيفي نسخ لصق، شركة مرموقة ووظيفة تحدي', 'الهدف: وظيفة. شكرًا على الوضوح', 'هالفقرة تنحذف وما أحد بيلاحظ', 'كل الشركات "مرموقة" لين تشوف الراتب'],
    courses: ['دورات كثيرة وخبرة قليلة، جامع شهادات حضور؟', 'الدورة ساعتين وحطيتها كأنها ماجستير'],
    left: ['تكتب سبب تركك للشغل؟ وتبي المدير الجديد يقراها؟', 'المدير القديم ما قدّرك، والجديد بعد بيكون ما يقدّرك', 'هذي معلومة تقولها لربعك، مو للمدير الجاي'],
    hop: ['تنقلت أكثر من مسافر ترانزيت، كل سنة في شركة؟', 'السيرة كأنها تذاكر طيران، كل محطة كم شهر', 'الوظائف تبدّلها أسرع من الجوال'],
    noexp: ['دورت على الخبرة وما لقيتها، ناوي تتعلم على حسابنا؟', 'الخبرة: قريبًا', 'كل شي موجود إلا الشغل'],
    noach: ['ولا رقم ولا إنجاز، كأنك كنت تداوم وتروح بس', 'وش سويت بالضبط؟ السيرة ما قالت', 'مسؤوليات كثيرة وإنجاز ولا واحد'],
    long: ['هذي سيرة ولا رواية؟ المدير عنده دوام يا شيخ', 'المدير وقف عند الصفحة الثانية ونام', 'لو تختصرها كان قراها كاملة'],
    short: ['السيرة أقصر من رسالة واتساب، وين باقي حياتك؟', 'خلصت السيرة قبل ما يخلص الشاهي', 'قصيرة لدرجة إن المدير قلبها يدور الباقي']
  };
  const HEAD = {
    stamp: ['السيرة تمشي، المدير بيختمها وهو متضايق', 'مقبولة… بس لا تشوف نفسك علينا', 'أخيرًا سيرة تنقرا، ختمناها', 'المدير دوّر شي يرفضها عليه وما لقى', 'ختم القبول نزل، بس الطقطقة ما راحت', 'مقبول مبدئيًا، والمقابلة بتفضحك'],
    trash: ['للزبالة مع احترامي، رتبها وتعال', 'المدير قرا أول سطرين وطلب قهوة ثانية', 'هالسيرة تبي سيرة ثانية تشرحها', 'الزبالة أولى فيها من الأرشيف', 'المدير ما كمّلها، وهذا يكفي', 'رُفضت بالإجماع… والإجماع هو المدير'],
    blank: ['ورقة بيضاء؟ حتى الطابعة استحت تطبعها', 'رفعت ورقة فاضية وتبي وظيفة؟ ما شاء الله على الثقة', 'السيرة هذي أنظف من مستقبلك المهني', 'المدير لبس نظارته وطلع ما فيه شي يقراه']
  };
  const PRAISE = {
    ach: ['فيه أرقام وإنجازات واضحة، هذا اللي يبيه أي مدير', 'الإنجازات بالأرقام رفعتك، لا تشيلها أبد'],
    skills: ['المهارات التقنية حقتك محترمة، لا تخبيها تحت الكلام العام', 'عندك أدوات حقيقية، قدّمها أول السيرة'],
    exp: ['عندك خبرة فعلية، بس تحتاج تبيّنها صح', 'سنين الخبرة موجودة، باقي بس الترتيب'],
    edu: ['الشهادة موجودة، على الأقل درست وتعبت', 'التعليم مكتوب بشكل واضح، هذي نقطة لك'],
    none: ['شجاع إنك رفعتها، هذا بحد ذاته إنجاز', 'على الأقل الخط واضح', 'رفعتها وأنت عارف، هذي ثقة']
  };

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

  function judgeText(clean, pages) {
    const words = clean.split(/\s+/).filter(w => /[\p{L}\d]/u.test(w)).length;
    const used = new Set();
    const say = key => { const pool = LINES[key].filter(l => !used.has(l)); const l = pick(pool.length ? pool : LINES[key]); used.add(l); return l; };

    if (words < 25) {
      const b = HEAD.blank.slice().sort(() => Math.random() - .5);
      return {
        verdict: 'trash', headline: b[0],
        roasts: [
          { quote: firstWords(clean, 6), line: 'هذا كل اللي عندك؟ رسالة "تم" في واتساب أطول منها' },
          { quote: '(الخبرة)', line: 'دورت على الخبرة، دورت على المهارات، لقيت بس الهواء' },
          { quote: '(المهارات)', line: b[1] }
        ],
        praise: 'على الأقل ما فيها أخطاء إملائية… لأنها فاضية',
        tip: 'اكتب خبراتك ومهاراتك وإنجازاتك بالأرقام، وبعدها تعال نتفاهم'
      };
    }

    clean = clean.replace(/\[(email|number|link)\]/g, ' ');
    const f = {};
    for (const k in L) f[k] = findAll(clean, L[k]);
    const skills = findAll(clean, SKILLS);
    const y = years(clean), edu = EDU.test(clean), ach = ACH.test(clean), left = LEFT.test(clean);
    const hop = y.jobs >= 3 && y.total / y.jobs < 1.3;
    const longCV = words > 1100 || pages > 3, shortCV = words < 50;
    const buzzCount = ['pressure', 'team', 'learner', 'hard', 'passion', 'selfm', 'softs', 'motiv'].reduce((n, k) => n + f[k].length, 0);
    const hobbies = ['sleep', 'games', 'football', 'friends', 'shopping', 'travel'].filter(k => f[k].length);

    // verdict
    let score = 0;
    if (y.total >= 2) score += 2; else if (y.total >= 1) score += 1;
    if (edu) score += 1;
    if (skills.length >= 3) score += 1;
    if (ach) score += 1;
    if (buzzCount >= 3) score -= 1;
    if (f.social.length) score -= 1;
    if (f.title.length && !ach) score -= 1;
    if (left) score -= 1;
    if (hop) score -= 1;
    if (shortCV) score -= 2;
    if (longCV) score -= 1;
    const verdict = score >= 3 ? 'stamp' : 'trash';

    // roasts: the funniest, most specific things first
    const roasts = [];
    const add = (quote, key) => { if (roasts.length < 5 && quote && !roasts.some(r => r.quote.toLowerCase() === quote.toLowerCase())) roasts.push({ quote, line: say(key) }); };
    if (f.title.length) add(around(clean, new RegExp(esc(f.title[0]), 'i'), 6) || f.title[0], 'title');
    if (f.social.length) add(f.social[0], 'social');
    if (left) add(around(clean, LEFT, 7), 'left');
    hobbies.slice(0, 2).forEach(k => add(f[k][0], k));
    if (f.motiv.length) add(f.motiv[0], 'motiv');
    if (hop) add('(تنقّلك بين الوظائف)', 'hop');
    ['pressure', 'team', 'learner', 'hard', 'passion', 'selfm'].filter(k => f[k].length).sort(() => Math.random() - .5).slice(0, 2).forEach(k => add(f[k][0], k));
    if (f.excel.length) add(f.excel[0], 'excel');
    if (f.office.length) add(f.office[0], 'office');
    if (f.internet.length) add(f.internet[0], 'internet');
    else if (f.email.length) add(f.email[0], 'email');
    if (f.objective.length) add(f.objective[0], 'objective');
    if (f.fluent.length) add(around(clean, new RegExp(esc(f.fluent[0]), 'i'), 4), 'fluent');
    if (f.refs.length) add(f.refs[0], 'refs');
    if (f.softs.length) add(f.softs[0], 'softs');
    if (f.courses.length >= 3) add(f.courses[0], 'courses');
    if (!y.total) add('(الخبرة)', 'noexp');
    if (!ach) add('(الإنجازات)', 'noach');
    if (longCV) add('(طول السيرة)', 'long');
    if (shortCV) add(firstWords(clean, 5), 'short');
    if (f.reading.length) add(f.reading[0], 'reading');
    if (roasts.length < 3) add('(الإنجازات بالأرقام)', 'noach');
    if (roasts.length < 3) add('(الترتيب)', 'long');

    const praise = ach ? pick(PRAISE.ach) : skills.length >= 3 ? pick(PRAISE.skills) : y.total >= 1 ? pick(PRAISE.exp) : edu ? pick(PRAISE.edu) : pick(PRAISE.none);
    const tip = !ach ? 'حط إنجاز واحد على الأقل بالأرقام تحت كل وظيفة'
      : f.social.length || hobbies.length ? 'شيل الهوايات والسوشال ميديا، وحط مكانها مشاريع أو دورات لها علاقة بالوظيفة'
      : buzzCount >= 2 ? 'شيل الجمل المحفوظة وحط بدالها أمثلة من شغلك الحقيقي'
      : longCV ? 'اختصرها لصفحة أو صفحتين، المدير يقرا بسرعة'
      : 'رتب الأقسام: الخبرة أول، بعدها المهارات، والتعليم آخر شي';
    return { verdict, headline: pick(HEAD[verdict]), roasts, praise, tip };
  }

  window.CVRoast = {
    async judge(file, onStage) {
      onStage && onStage('read');
      const { text, pages } = await readCV(file);
      const { clean } = redact(text || '');
      onStage && onStage('think');
      await new Promise(r => setTimeout(r, 1400)); // the manager "reads" it
      return judgeText(clean, pages);
    },
    _redact: redact, _judge: judgeText
  };
})();
