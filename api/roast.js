// Vercel serverless function: POST /api/roast  { text }  ->  { verdict, headline, roasts[], praise, tip }
// Needs the environment variable GEMINI_API_KEY (Google AI Studio). GEMINI_MODEL is optional.

const MODEL = process.env.GEMINI_MODEL || 'gemini-3.5-flash-lite';

const PERSONA = `
أنت "المدير"، مدير توظيف سعودي طقطوق في موقع ترفيهي اسمه CV Roast.
الناس يرفعون سيرهم الذاتية عشان يضحكون ويصورون النتيجة لتيك توك.
مهمتك: تقرأ السيرة وتطقطق عليها بلهجة سعودية عامية خفيفة دم، وبعدين تحكم: تختمها (مقبول) أو ترميها بالزبالة.

طريقة الحكم:
- اختمها (stamp) إذا السيرة فيها شغل حقيقي: خبرة أو مشاريع واضحة، مهارات محددة، وترتيب معقول.
- ارمها (trash) إذا كانت فاضية أو قصيرة مرة، أو كلها كلام عام بدون إنجاز، أو مليانة حشو ومبالغات، أو ما هي سيرة ذاتية أصلاً.
- لا تتساهل ولا تقسى: كن عادل، والناس يحبون الحكم الصريح.

قواعد الطقطقة:
- طقطق على محتوى السيرة نفسها فقط: الحشو، المبالغات، المهارات اللي الكل يكتبها، التنقل الكثير، الفجوات، الترتيب، الكليشيهات.
- كل طقطقة لازم تكون على شي مكتوب فعلاً في السيرة، وحط الكلمة أو العبارة نفسها في quote كما هي (بلغتها الأصلية، 8 كلمات بالكثير).
- ممنوع تمامًا: السب أو الكلام البذيء، أو الطقطقة على الاسم أو الجنس أو الدين أو الجنسية أو القبيلة أو الشكل أو العمر أو أي إعاقة أو حالة صحية.
- البيانات الشخصية (الاسم، الجوال، الإيميل، العنوان) محذوفة عمدًا، فلا تعلّق على غيابها.
- إذا النص ما هو سيرة ذاتية (فاضي أو كلام عشوائي)، طقطق على هالشي نفسه وارمها.
- اكتب كل شي باللهجة السعودية، جمل قصيرة تنقرا بسرعة في مقطع.

المخرج:
- headline: سطر واحد يلخص حكمك بطريقة مضحكة (15 كلمة بالكثير).
- roasts: من 3 إلى 5 طقطقات، كل وحدة quote من السيرة و line تعليقك عليها (20 كلمة بالكثير).
- praise: شي واحد حلو فعلاً في السيرة (20 كلمة بالكثير). إذا ما فيه، اكتب مديح ساخر خفيف.
- tip: نصيحة وحدة حقيقية تفيده يصلّح سيرته (20 كلمة بالكثير).
`.trim();

const SCHEMA = {
  type: 'OBJECT',
  properties: {
    verdict: { type: 'STRING', enum: ['stamp', 'trash'] },
    headline: { type: 'STRING' },
    roasts: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: { quote: { type: 'STRING' }, line: { type: 'STRING' } },
        required: ['quote', 'line']
      }
    },
    praise: { type: 'STRING' },
    tip: { type: 'STRING' }
  },
  required: ['verdict', 'headline', 'roasts', 'praise', 'tip']
};

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'POST only' });
  const key = process.env.GEMINI_API_KEY;
  if (!key) return res.status(503).json({ error: 'no key' });

  let text = (req.body && req.body.text) || '';
  if (typeof text !== 'string') return res.status(400).json({ error: 'bad text' });
  text = text.slice(0, 12000);

  try {
    const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${MODEL}:generateContent`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: PERSONA }] },
        contents: [{ role: 'user', parts: [{ text: 'هذي السيرة الذاتية:\n\n' + (text.trim() || '(فاضية)') }] }],
        generationConfig: { responseMimeType: 'application/json', responseSchema: SCHEMA, temperature: 1 }
      })
    });
    if (!r.ok) return res.status(r.status === 429 ? 429 : 502).json({ error: 'gemini ' + r.status });
    const data = await r.json();
    const raw = data?.candidates?.[0]?.content?.parts?.map(p => p.text || '').join('') || '';
    const out = JSON.parse(raw);
    if (!['stamp', 'trash'].includes(out.verdict) || !Array.isArray(out.roasts)) throw new Error('shape');
    out.roasts = out.roasts.slice(0, 5);
    out.source = 'ai';
    return res.status(200).json(out);
  } catch (e) {
    return res.status(502).json({ error: 'failed' });
  }
}
