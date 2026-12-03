/* BrandWise free CV check: runs fully in the visitor's browser. Nothing is uploaded. */
(() => {
  const WA = '260979192773';
  const $ = id => document.getElementById(id);
  const drop = $('cvDrop'), fileIn = $('cvFile'), status = $('cvStatus'), out = $('cvOut');
  if (!drop) return;

  const LIBS = {
    pdf: 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.min.js',
    pdfWorker: 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js',
    docx: 'https://cdnjs.cloudflare.com/ajax/libs/mammoth/1.6.0/mammoth.browser.min.js',
    ocr: 'https://cdn.jsdelivr.net/npm/tesseract.js@5.1.1/dist/tesseract.min.js'
  };
  const MAX_OCR_PAGES = 4;
  const wordCount = t => (t.match(/[A-Za-z][A-Za-z'’-]*/g) || []).length;
  const loaded = {};
  const loadScript = src => loaded[src] || (loaded[src] = new Promise((ok, fail) => {
    const s = document.createElement('script');
    s.src = src; s.onload = ok; s.onerror = () => { delete loaded[src]; fail(new Error('load')); };
    document.head.appendChild(s);
  }));

  const esc = s => String(s).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const setStatus = (msg, err) => { status.textContent = msg || ''; status.classList.toggle('err', !!err); };

  /* ---------- reading files ---------- */
  async function pdfText(buf) {
    await loadScript(LIBS.pdf);
    const lib = window.pdfjsLib;
    lib.GlobalWorkerOptions.workerSrc = LIBS.pdfWorker;
    const base = 'https://cdn.jsdelivr.net/npm/pdfjs-dist@3.11.174/';
    const doc = await lib.getDocument({ data: buf, cMapUrl: base + 'cmaps/', cMapPacked: true, standardFontDataUrl: base + 'standard_fonts/' }).promise;
    let text = '';
    for (let p = 1; p <= doc.numPages; p++) {
      const page = await doc.getPage(p);
      const tc = await page.getTextContent();
      let lastY = null, lastEnd = null;
      for (const it of tc.items) {
        if (!('str' in it)) continue;
        const x = it.transform[4], y = it.transform[5];
        if (lastY !== null && Math.abs(y - lastY) > 2) text += '\n';
        else if (lastEnd !== null && x - lastEnd > 1 && !/\s$/.test(text) && !/^\s/.test(it.str)) text += ' ';
        text += it.str;
        if (it.hasEOL) { text += '\n'; lastY = null; lastEnd = null; continue; }
        lastY = y; lastEnd = x + (it.width || 0);
      }
      text += '\n\n';
    }
    return { text, pages: doc.numPages, doc };
  }

  /* text drawn as pictures (scans, photos, Word "bitmap text" PDFs): read it with OCR on this device */
  async function ocrImages(sources) {
    await loadScript(LIBS.ocr);
    let i = 0;
    const show = pct => setStatus(`Reading the text in your CV… page ${i + 1} of ${sources.length} (${pct}%). This can take up to a minute.`);
    const worker = await window.Tesseract.createWorker('eng', 1, {
      logger: m => { if (m.status === 'recognizing text') show(Math.round(m.progress * 100)); }
    });
    let text = '';
    try {
      for (; i < sources.length; i++) {
        show(0);
        const src = typeof sources[i] === 'function' ? await sources[i]() : sources[i];
        const { data } = await worker.recognize(src);
        text += data.text + '\n\n';
      }
    } finally { await worker.terminate(); }
    return text;
  }
  function pdfPageImages(doc) {
    const n = Math.min(doc.numPages, MAX_OCR_PAGES), list = [];
    for (let p = 1; p <= n; p++) list.push(async () => {
      const page = await doc.getPage(p);
      const vp = page.getViewport({ scale: 2 });
      const c = document.createElement('canvas');
      c.width = vp.width; c.height = vp.height;
      const ctx = c.getContext('2d');
      ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height);
      await page.render({ canvasContext: ctx, viewport: vp }).promise;
      return c;
    });
    return list;
  }
  async function docxText(buf) {
    await loadScript(LIBS.docx);
    const r = await window.mammoth.extractRawText({ arrayBuffer: buf });
    return { text: r.value, pages: null };
  }

  async function handleFile(f) {
    if (!f) return;
    const name = f.name.toLowerCase();
    if (f.size > 20 * 1024 * 1024) return setStatus('That file is over 20 MB. Please use a smaller PDF or Word file.', true);
    if (/\.(heic|heif)$/.test(name)) return setStatus('iPhone HEIC photos can\'t be read here. Please use a PDF, Word file or JPG, or paste your CV text below.', true);
    if (/\.doc$/.test(name)) return setStatus('Older Word (.doc) files can\'t be read here. Save it as PDF or .docx, or paste the text below.', true);
    setStatus('Reading your CV…');
    try {
      const buf = await f.arrayBuffer();
      const head = new TextDecoder().decode(new Uint8Array(buf.slice(0, 5)));
      let r;
      if (name.endsWith('.pdf') || f.type === 'application/pdf' || head.startsWith('%PDF')) {
        r = await pdfText(buf);
        if (wordCount(r.text) < 40) r.text = await ocrImages(pdfPageImages(r.doc));
      }
      else if (/^image\/(jpeg|png|webp)$/.test(f.type) || /\.(jpe?g|png|webp)$/.test(name)) r = { text: await ocrImages([f]), pages: 1 };
      else if (name.endsWith('.docx') || /wordprocessingml/.test(f.type) || head.startsWith('PK')) r = await docxText(buf);
      else if (name.endsWith('.txt')) r = { text: new TextDecoder().decode(buf), pages: null };
      else return setStatus('Please choose a PDF or Word (.docx) file.', true);
      analyse(r.text, r.pages, f.name);
    } catch (e) {
      setStatus(e.message === 'load'
        ? 'We couldn\'t load the file reader. Check your internet connection and try again, or paste your CV text below.'
        : 'We couldn\'t read that file. It may be protected or damaged. Try another copy, or paste your CV text below.', true);
    }
  }

  /* ---------- the checks ---------- */
  const ACTION = ['achieved','managed','led','developed','created','designed','implemented','improved','increased','reduced','organised','organized','coordinated','supervised','trained','built','launched','delivered','negotiated','prepared','analysed','analyzed','planned','established','generated','resolved','streamlined','introduced','mentored','oversaw','handled','processed','conducted','initiated','executed','facilitated','secured','won','saved','grew','boosted','collaborated','maintained','monitored','produced','raised','restructured','spearheaded','taught','compiled','drafted','audited','budgeted','presented','recruited','served','completed','headed','directed','expanded','upgraded','installed','administered','sold','closed','exceeded','awarded','founded','reviewed','designed','tested','operated','dispatched','reconciled'];
  const CLICHES = [
    [/\bhard[- ]?working\b/i, 'hardworking'], [/\bteam player\b/i, 'team player'], [/\bgo[- ]getter\b/i, 'go-getter'],
    [/\bself[- ]motivated\b/i, 'self-motivated'], [/\bdetail[- ]oriented\b/i, 'detail-oriented'],
    [/\bthink(ing)? outside the box\b/i, 'think outside the box'], [/\bresults?[- ](oriented|driven)\b/i, 'results-driven'],
    [/\bresponsible for\b/i, 'responsible for'], [/\bduties (included|include)\b/i, 'duties included'],
    [/\breferences (are )?available (up)?on request\b/i, 'references available on request'],
    [/\bseeking a challenging\b/i, 'seeking a challenging position'], [/\bto whom it may concern\b/i, 'to whom it may concern'],
    [/\bpassionate\b/i, 'passionate'], [/\bdynamic\b/i, 'dynamic']
  ];
  const TYPOS = {responsibilites:'responsibilities',responsibilty:'responsibility',acheive:'achieve',acheived:'achieved',acheivement:'achievement',acheivements:'achievements',recieve:'receive',recieved:'received',seperate:'separate',managment:'management',experiance:'experience',proffesional:'professional',profesional:'professional',commited:'committed',oppurtunity:'opportunity',oportunity:'opportunity',excellant:'excellent',succesful:'successful',sucessful:'successful',succesfully:'successfully',adress:'address',dilligent:'diligent',refference:'reference',referances:'references',refferences:'references',vitea:'vitae',knowlege:'knowledge',comunication:'communication',communcation:'communication',enviroment:'environment',goverment:'government',maintainance:'maintenance',maintenence:'maintenance',accomodation:'accommodation',occured:'occurred',untill:'until',begining:'beginning',beleive:'believe',calender:'calendar',definately:'definitely',independant:'independent',liason:'liaison',neccessary:'necessary',necessery:'necessary',occassion:'occasion',organisaton:'organisation',payed:'paid',persue:'pursue',posses:'possess',prefered:'preferred',reccomend:'recommend',recomend:'recommend',schedual:'schedule',sincerly:'sincerely',strenght:'strength',strenghts:'strengths',supervisior:'supervisor',techinical:'technical',tranferable:'transferable',writting:'writing',attatchment:'attachment',attachement:'attachment',bachelors:"bachelor's",certficate:'certificate',certificat:'certificate',secondry:'secondary',grammer:'grammar',computor:'computer',langauge:'language',languanges:'languages',fluant:'fluent'};
  const PERSONAL = [
    [/\b(date of birth|d\.\s?o\.\s?b\.?|dob)\b/i, 'Date of birth'], [/\bmarital status\b/i, 'Marital status'],
    [/\b(religion|denomination)\b/i, 'Religion'], [/\btribe\b/i, 'Tribe'],
    [/\bNRC\b|national registration card/, 'NRC number'], [/\bgender\b|\bsex\s*:/i, 'Gender'],
    [/\b(number|no\.?) of children\b|\bdependants\s*:/i, 'Number of children'], [/\bage\s*:/i, 'Age'],
    [/\bhealth status\b/i, 'Health status']
  ];
  const BAD_EMAIL = /(sexy|babe|baby|cute|swag|lover|sweet|killer|bae|honey|4eva|4ever|xoxo|gangsta|gangster|thug|naughty|hottie|playboy|bigboy|badboy|badgirl)/i;
  const SECTIONS = {
    profile: /\b(profile|summary|about me|personal statement|objective)\b/i,
    experience: /\b(experience|employment|work history|career history|internships?|industrial attachment|attachments?)\b/i,
    education: /\b(education|qualifications?|academic)\b/i,
    skills: /\b(skills|competenc(e|ies)|strengths|expertise)\b/i,
    references: /\b(references|referees)\b/i
  };

  function analyse(raw, pages, fileName) {
    const text = raw.replace(/ /g, ' ').replace(/[ \t]+/g, ' ');
    const words = wordCount(text);
    if (words < 40) {
      return setStatus('We couldn\'t make out the text in this file. The image may be too blurry or dark. Please upload the original Word or PDF file, paste your CV text below, or send it to us on WhatsApp for a free review.', true);
    }
    setStatus('');
    const lines = text.split(/\n+/).map(l => l.trim()).filter(Boolean);
    const headingHas = re => lines.some(l => l.split(/\s+/).length <= 5 && re.test(l));
    // with readable line breaks only trust headings; if the file came out as one blob, fall back to a loose match
    const has = re => headingHas(re) || (lines.length < 12 && re.test(text));

    const bad = [], warn = [], good = [];
    let score = 0;

    // contact details (15)
    const email = (text.match(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i) || [])[0];
    const phone = /(\+?260|\b0)[\s-]?[79]\d[\d\s-]{6,10}\d/.test(text) || /\+\d{1,3}[\s-]?\d[\d\s-]{6,12}\d/.test(text);
    const place = /\b(lusaka|kitwe|ndola|livingstone|kabwe|chingola|mufulira|luanshya|solwezi|chipata|kasama|mongu|mansa|kaoma|choma|mazabuka|kafue|chililabombwe|zambia|address|p\.?\s?o\.?\s?box)\b/i.test(text);
    if (email) score += 6; if (phone) score += 6; if (place) score += 3;
    const missing = [!email && 'email address', !phone && 'phone number', !place && 'town or city'].filter(Boolean);
    if (missing.length) (missing.length > 1 || !phone ? bad : warn).push({ t: `Add your ${missing.join(' and ')}`, d: 'Employers need a quick way to reach you. Put your phone, email and town at the top of page one.' });
    else good.push({ t: 'Contact details are complete', d: 'Phone, email and location are all there.' });
    if (email && BAD_EMAIL.test(email.split('@')[0])) { score -= 4; bad.push({ t: 'Use a more professional email address', d: `“${esc(email)}” may put an employer off. Create a simple one with your name, for example firstname.lastname@gmail.com.` }); }
    if (/linkedin\.com\//i.test(text)) good.push({ t: 'LinkedIn profile included', d: 'Recruiters often check it, so keep it up to date.' });
    else warn.push({ t: 'Add your LinkedIn profile link', d: 'A short LinkedIn link lets recruiters see more about you. Don\'t have one? We can set it up for you.' });

    // sections (35)
    const sec = {}; Object.keys(SECTIONS).forEach(k => sec[k] = has(SECTIONS[k]));
    if (sec.profile) {
      score += 7;
      if (headingHas(/\bobjective\b/i) && !headingHas(/\b(profile|summary)\b/i)) warn.push({ t: 'Swap your “Objective” for a profile', d: 'Objectives talk about what you want. A 3–4 line profile says what you offer: your field, years of experience and your biggest strength.' });
      else good.push({ t: 'Has a profile or summary', d: 'A strong opening helps the reader decide quickly.' });
    } else bad.push({ t: 'Add a short profile at the top', d: 'Write 3–4 lines on who you are, your experience and what you are good at. It is the first thing a recruiter reads.' });
    if (sec.experience) { score += 10; good.push({ t: 'Has a work experience section', d: 'List your most recent job first.' }); }
    else bad.push({ t: 'Add work experience', d: 'Include jobs, internships, industrial attachments, volunteering or church and community roles, each with dates and what you achieved.' });
    if (sec.education) { score += 8; good.push({ t: 'Has an education section', d: 'Start with your highest qualification.' }); }
    else bad.push({ t: 'Add your education', d: 'List your qualifications with the school or college name and year, highest first.' });
    if (sec.skills) { score += 7; good.push({ t: 'Has a skills section', d: 'Match these skills to the job advert you are applying for.' }); }
    else bad.push({ t: 'Add a skills section', d: 'List 6–10 skills that match the job: computer programs, languages, licences and job-specific skills.' });
    if (sec.references) { score += 3; good.push({ t: 'Has references', d: 'Make sure your referees know they may be called.' }); }
    else warn.push({ t: 'Add references', d: 'Most Zambian employers expect two or three referees with their title and phone number.' });

    // length (10)
    const estPages = pages || Math.max(1, Math.round(words / 450));
    if (words < 180) bad.push({ t: 'Your CV is too short', d: `Only about ${words} words. Add more detail on what you did and achieved in each role.` });
    else if (words < 300) { score += 5; warn.push({ t: 'Your CV is a little short', d: `About ${words} words. Add a line or two of results under each job.` }); }
    else if (words <= 1000 && estPages > 2) { score += 7; warn.push({ t: `Try to fit it on 2 pages`, d: `Your CV runs to ${estPages} pages. Tighten the layout or trim older roles so it fits on two.` }); }
    else if (words <= 1000) { score += 10; good.push({ t: 'Good length', d: `About ${words} words, roughly ${estPages} page${estPages > 1 ? 's' : ''}. One to two pages is ideal.` }); }
    else if (words <= 1300) { score += 5; warn.push({ t: 'Your CV is getting long', d: `About ${words} words. Try to keep it to two pages by cutting older or less relevant details.` }); }
    else bad.push({ t: 'Your CV is too long', d: `About ${words} words. Recruiters skim, so cut it down to two pages and focus on your last 10 years.` });

    // impact (20)
    const lower = text.toLowerCase();
    const verbHits = new Set(); let verbCount = 0;
    ACTION.forEach(v => { const m = lower.match(new RegExp('\\b' + v + '\\b', 'g')); if (m) { verbHits.add(v); verbCount += m.length; } });
    score += Math.min(10, Math.round(verbCount * 10 / 8));
    if (verbCount >= 8) good.push({ t: 'Strong action words', d: `You use ${verbCount} action words such as “${[...verbHits].slice(0, 3).join('”, “')}”.` });
    else (verbCount < 3 ? bad : warn).push({ t: 'Start your points with action words', d: `We found only ${verbCount}. Begin each point with a verb like managed, led, improved, trained or delivered, rather than “responsible for”.` });
    const scrub = text.replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, '').replace(/(\+?260|\b0)[\s-]?[79]\d[\d\s-]{6,10}\d/g, '');
    const nums = (scrub.match(/\d+(\.\d+)?\s?%|\b(K|ZMW|ZK|USD|US\$|\$)\s?\d[\d,.]*\s?(k|m|million|thousand)?\b|\b\d[\d,]*\+?\s(clients|customers|staff|people|students|pupils|learners|employees|workers|projects|members|sales|units|schools|branches|teams?|patients|users|followers|accounts|farmers|households|events|stores|shops|vehicles|reports)\b/gi) || []).length;
    score += Math.min(10, Math.round(nums * 10 / 3));
    if (nums >= 3) good.push({ t: 'Shows results with numbers', d: `We found ${nums} measurable results. Numbers make your achievements believable.` });
    else warn.push({ t: 'Add numbers to show your results', d: 'For example: “Trained 15 new staff”, “Increased sales by 20%” or “Managed a budget of K50,000”. Numbers stand out.' });

    // clean writing (20)
    let clean = 20;
    const pers = PERSONAL.filter(([re]) => re.test(text)).map(([, n]) => n);
    if (pers.length) { clean -= Math.min(8, pers.length * 4); bad.push({ t: 'Remove personal details', d: `We found: ${pers.join(', ')}. Employers don't need these, they can lead to unfair judgement, and your NRC number can be misused if your CV is shared.` }); }
    const cl = CLICHES.filter(([re]) => re.test(text)).map(([, n]) => n);
    if (cl.length) { clean -= Math.min(6, cl.length * 2); warn.push({ t: 'Replace overused phrases', d: `“${cl.join('”, “')}”. Everyone writes these. Show it with an example or a result instead.` }); }
    const ty = [...new Set((lower.match(/[a-z]+/g) || []).filter(w => TYPOS[w]))];
    if (ty.length) { clean -= Math.min(6, ty.length * 2); bad.push({ t: 'Fix spelling mistakes', d: ty.slice(0, 6).map(w => `${esc(w)} → ${TYPOS[w]}`).join(', ') + '. One typo can cost you an interview.' }); }
    else good.push({ t: 'No common spelling mistakes found', d: 'Still ask someone to proofread it before you send it.' });
    const firstP = (text.match(/\bI\b|\b(my|me)\b/g) || []).length;
    if (firstP > 8) { clean -= 3; warn.push({ t: 'Use fewer “I” and “my”', d: `Used ${firstP} times. CVs read better without them: “Managed a team of 6” instead of “I managed a team of 6”.` }); }
    if (/^\s*curriculum vitae\b/i.test(text)) warn.push({ t: 'Use your name as the title', d: 'Put your full name at the top in large letters instead of “Curriculum Vitae”.' });
    score += Math.max(0, clean);

    // dates
    const years = (text.match(/\b(19[6-9]\d|20[0-3]\d)\b/g) || []).map(Number);
    if (years.length < 2) warn.push({ t: 'Add dates', d: 'Show the start and end year for each job and qualification.' });
    else {
      const latest = Math.max(...years), now = new Date().getFullYear();
      if (latest < now - 2 && !/\b(present|current|to date|now)\b/i.test(text)) warn.push({ t: 'Is your CV up to date?', d: `The latest year we found is ${latest}. Add anything you have done since then.` });
    }

    score = Math.max(0, Math.min(100, Math.round(score)));
    render(score, { words, estPages, verbCount, nums }, bad, warn, good, fileName);
  }

  /* ---------- results ---------- */
  function render(score, st, bad, warn, good, fileName) {
    const band = score >= 85 ? ['Excellent', 'Your CV is in great shape. A few small touches and it is ready to send.', '#3ddc97']
      : score >= 70 ? ['Good', 'A solid CV. Fix the points below and it will stand out more.', '#ffb547']
      : score >= 50 ? ['Needs work', 'Your CV has the basics, but some important things are missing or holding it back.', '#ff8a5c']
      : ['Needs a rewrite', 'Your CV is likely to be passed over. The fixes below will help, or let our writers rebuild it for you.', '#ff5c7a'];
    const C = 2 * Math.PI * 52;
    const list = (arr, cls) => arr.map(i => `<li class="${cls}"><b>${i.t}</b><span>${i.d}</span></li>`).join('');
    const msg = `Hello BrandWise! I used the free CV check on your website and scored ${score}/100. I'd like help improving my CV.`;
    out.innerHTML = `
      <div class="cvr-top">
        <div class="ring"><svg viewBox="0 0 120 120"><circle cx="60" cy="60" r="52" class="trk"/><circle cx="60" cy="60" r="52" class="val" style="stroke:${band[2]};stroke-dasharray:${C};stroke-dashoffset:${C}"/></svg><div><b>${score}</b><small>/100</small></div></div>
        <div><span class="band" style="color:${band[2]}">${band[0]}</span><p>${band[1]}</p>${fileName ? `<small class="fn">${esc(fileName)}</small>` : ''}</div>
      </div>
      <div class="cvr-stats"><div><b>${st.words}</b><span>words</span></div><div><b>~${st.estPages}</b><span>page${st.estPages > 1 ? 's' : ''}</span></div><div><b>${st.verbCount}</b><span>action words</span></div><div><b>${st.nums}</b><span>results with numbers</span></div></div>
      ${bad.length ? `<h4>Fix these first</h4><ul class="cvr-list">${list(bad, 'bad')}</ul>` : ''}
      ${warn.length ? `<h4>Worth improving</h4><ul class="cvr-list">${list(warn, 'warn')}</ul>` : ''}
      ${good.length ? `<h4>Doing well</h4><ul class="cvr-list">${list(good, 'good')}</ul>` : ''}
      <div class="cvr-cta"><div><b>Want a CV that gets interviews?</b><span>Our writers can rewrite it for you, with a cover letter to match.</span></div>
        <a class="btn btn-primary" target="_blank" rel="noopener" href="https://wa.me/${WA}?text=${encodeURIComponent(msg)}">Get my CV rewritten</a></div>
      <button type="button" class="cvr-again" id="cvAgain">Check another CV</button>`;
    out.classList.add('has');
    requestAnimationFrame(() => requestAnimationFrame(() => { const v = out.querySelector('.val'); if (v) v.style.strokeDashoffset = C * (1 - score / 100); }));
    $('cvAgain').onclick = () => { fileIn.value = ''; $('cvSection').scrollIntoView({ behavior: 'smooth' }); fileIn.click(); };
    if (window.innerWidth < 1000) out.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  /* ---------- wiring ---------- */
  fileIn.addEventListener('change', () => handleFile(fileIn.files[0]));
  ['dragenter', 'dragover'].forEach(ev => drop.addEventListener(ev, e => { e.preventDefault(); drop.classList.add('over'); }));
  ['dragleave', 'drop'].forEach(ev => drop.addEventListener(ev, e => { e.preventDefault(); drop.classList.remove('over'); }));
  drop.addEventListener('drop', e => handleFile(e.dataTransfer.files[0]));
  $('cvPasteToggle').addEventListener('click', () => { const b = $('cvPasteBox'); b.hidden = !b.hidden; if (!b.hidden) $('cvText').focus(); });
  $('cvPasteGo').addEventListener('click', () => {
    const t = $('cvText').value.trim();
    if (!t) return setStatus('Paste your CV text first.', true);
    analyse(t, null, '');
  });
})();
