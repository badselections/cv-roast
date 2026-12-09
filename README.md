# CV Roast

Upload a CV (PDF or image). The manager reads it, roasts it in Saudi dialect, and either stamps it or throws it in the trash.

- Text is read in the browser (pdf.js for PDF, Tesseract for images).
- Name, phone, email, links and ID numbers are removed in the browser before anything is sent.
- `api/roast.js` is a Vercel function that asks Gemini. If it is unavailable, the page uses built-in rules.

## Setup on Vercel
Add an environment variable `GEMINI_API_KEY` (Google AI Studio key). Optional: `GEMINI_MODEL`.
