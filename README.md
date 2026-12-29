# Doline School, web

Doline School in a browser: pupils, registers, marks, report cards, fees, staff and settings, on the
same cloud as the phone and computer apps (`../doline-school`). It needs an internet connection; the
apps are the ones that work offline.

Next.js, TypeScript and Tailwind CSS. The site is static: the browser talks to the cloud directly, and
the database checks every read and change against the person's role.

## Run it

```bash
cp .env.example .env.local   # the address and publishable key are already filled in
npm install
npm run dev                  # the live cloud: real schools
```

`npm run mock` runs the site on port 3027 with a made-up school in memory instead. Sign in as
`head@school.test` with the code `123456`; the PIN is `4321`. It and `npm test` use the real database
rules, so first run `npm install` in `../doline-school/supabase/tests` (or point `SCHOOL_CLOUD_TESTS`
at a copy of that folder which has it).

## Where it runs

https://school.dolinesystems.com, the Vercel project `doline-school-web`. Merging into `main` on
GitHub puts it online by itself, so run `npm test` before merging. See CONTRIBUTING.md for the branches.

## How it is made

| File | What it does |
| --- | --- |
| `src/lib/types.ts` | The rows, exactly as the apps store them |
| `src/lib/domain.ts` | Roles, grading and text rules, the same as the apps' `domain/` |
| `src/lib/school.ts` | The open school: loads it, refreshes it, checks and sends each change |
| `src/lib/cloud.ts` | Sign-in and calls to the cloud |
| `src/ui/` | The screens |

**Change the rules in both places.** Grading and access are written once in Kotlin and once here.
After changing a row, run `node tests/web-rows.ts ../doline-school/composeApp/src/desktopTest/resources/web-rows.json`,
then the apps' `WebRowsTest`, which checks that the apps can read what the web writes.

Shared files are made in the browser: `src/lib/tables.ts` (the lists), `excel.ts` and `pdf.ts` (with jsPDF and the Roboto
fonts in `public/fonts`, both fetched only when a PDF is made). They repeat the apps' `print/` folder: change both together.

## Privacy

- Pupils' records stay in memory and go when the tab closes. The browser stores only the sign-in, a
  device id (for receipt numbers) and a count of wrong PINs.
- The page asks for the PIN when it is opened again and after 15 minutes without use. That stops a
  passer-by, not someone who can use the browser's developer tools: sign out on a computer you do not trust.
- Signing out affects this browser only. Someone who joined with a code needs a new one afterwards.
