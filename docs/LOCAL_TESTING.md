# Testing without a deployment

Since 2027-01-01 Railway is on the Free plan and its deployments are restricted. Development continues locally; nothing here needs Railway, a paid service or a real key.

## Rules while deployments are restricted
- Keep the running staging deployment: no manual redeploys, no variable changes that are not needed for a planned deployment.
- Every push to `feat/mvp-foundation` can start a Railway deployment, and it deploys the Trigger.dev tasks. Railway documents no commit-message switch to skip one. So commit locally and push finished work **once**, after all checks below pass.
- The web app and the worker can now be different versions. Keep changes to job and Reel inputs optional, so either side accepts data from the other.

## Checks
| Check | Command | Needs |
|---|---|---|
| Lint, types, build | `npm run lint`, `npm run typecheck`, `npm run build` | – |
| Migrations match the schema | `npm run db:check` | – |
| Unit and component tests | `npx vitest run` | – |
| Database tests | the same, with `TEST_DATABASE_URL` | A **disposable** PostgreSQL database |
| Reel assembly | the same | FFmpeg in `PATH`, or `FFMPEG_PATH` and `FFPROBE_PATH` |

Without a database or FFmpeg the tests that need them are skipped, not failed: read the "skipped" count. CI has both. To go faster, run `npx vitest run --shard=1/3` (2/3, 3/3) at the same time, each with its own database.

## What is covered locally
"Real" means the real program or database runs; "faked" means the other side is a stand-in written from its documentation.

| Feature | Real | Faked |
|---|---|---|
| Profile, ideas, drafts, series, storyboard, export | PostgreSQL | Sign-in, Gemini |
| Regenerating one section of a draft | PostgreSQL, the panel in a simulated browser | Sign-in, Gemini |
| Onboarding, brands, switching, isolation, AI context | PostgreSQL, with and without migration `0012`; the brand menu in a simulated browser | Sign-in, Gemini |
| Content quality scores | The rules, PostgreSQL | Sign-in, Gemini |
| Workspace isolation, limits, budgets, cost ledger | PostgreSQL | Providers |
| Plans, credits, orders, refunds, administration | PostgreSQL | Sign-in, Gemini, job provider, payment provider |
| Payme: calls, signatures, repeats, refunds, timeouts | PostgreSQL | Payme |
| Scene clips and animated pictures | PostgreSQL, job runner | fal.ai, storage, Trigger.dev |
| Generated voice-over | PostgreSQL, job runner | Gemini TTS, storage, Trigger.dev |
| Reel assembly: subtitles, voices, background music | FFmpeg | – |
| Account deletion after 30 days | PostgreSQL | Clerk, storage, Trigger.dev |
| Trimming and conversion to MP4 | FFmpeg, PostgreSQL | Storage, Trigger.dev |
| Reel requests, uploads, scheduled cleanup, cancellation | PostgreSQL | Storage, Trigger.dev |
| Instagram connection, Publish Now, token renewal | PostgreSQL | Instagram, storage, Trigger.dev |
| Calendar, approvals, scheduled posts, time zones | PostgreSQL, with and without migration `0013` | Sign-in, Instagram, storage, Trigger.dev |
| Error monitoring | Event building and filtering | Sentry |
| Editor, Reel and publish panel behaviour | React in jsdom | Server actions |

`npm run dev` also runs the app in a browser, but it uses the services named in `.env.local` (sign-in, database, storage). Check that they are development ones first; an agent must not open that file.

## Waiting for a deployment
Staging runs `74cb434` (2027-01-02), and every push is deployed there automatically. Checked there: every main page opens, script and `.srt` export, a trim, background music at "Loud", the voice-over controls are visible, and the quality panel of an episode at computer and phone width. Items 1 to 3 are free; the ones marked **paid** each need the user's approval.

1. Listen to a Reel with a real voice and real music, at all three volumes.
2. Trim a real phone video (MOV) and a WebM, and check the cut, the sound and the colors.
3. Harmless way to raise a test error for Sentry: `curl -X POST -H "content-type: multipart/form-data" --data x https://<site>/privacy` answers 500 and changes nothing.
4. **Paid:** one voice-over. Judge the Uzbek pronunciation (o‘, g‘, q, h) and compare the billed tokens with the ledger. Also shows whether `GEMINI_API_KEY` is set in Trigger.dev.
5. **Paid:** one Gemini text request, which failed with 503 on 2026-12-31.
6. **Paid, when fal.ai is funded:** one clip from a scene's picture, with the two open questions in [SESSION_HANDOFF](SESSION_HANDOFF.md), section 12.
7. Instagram: after the setup in [PUBLISHING](PUBLISHING.md#setting-it-up), connect the owner's account and post one test video. That page lists four questions only a real account can answer. The post is public.
8. Account deletion, which needs no Railway deployment: once `CLERK_SECRET_KEY` is set in Trigger.dev, `account-purge` runs should be "Completed". A real deletion can only be seen 30 days after a request.
9. Error monitoring: the test error of 2027-01-02 05:51 UTC (`unhandled_request_error`, `TypeError`) appears in Sentry, with no message text, URL or email in it.
10. Not checked live either: direct video upload, and ideas and drafts.
11. Draft sections: open a saved draft and look at the "Regenerate one section with AI" panel on a phone and a computer (free). **Paid:** regenerate one section, then restore the earlier version.
12. Content quality (free, except a new AI draft): see [Checking content quality](#checking-content-quality).

## Checking onboarding and brands on staging
Apply migration `0012` first; until then the brand menu is not shown and nothing else changes. No step here needs an AI request unless it says so.

1. **Existing account:** sign in. The dashboard opens, not the onboarding. The side menu has a brand menu with "No brand", and older ideas, drafts and series are still listed.
2. **Brand:** open "Brands and clients", choose Uzbek, add a brand with a wrong Instagram name (`a b`): the field is marked and the rest is kept. Correct it and save. The brand is now selected.
3. **Content:** write an idea, a blank draft and a series "I write it myself". Each page shows the brand.
4. **Switching:** add a second brand. The lists are empty. Switch back: the three items return. Choose "No brand": only older content. Switching while a draft is open leads to the list of drafts.
5. **Two tabs:** open "New draft" for the first brand, select the second one in another tab, then save in the first tab. The draft belongs to the first brand.
6. **Archive** the second brand: it leaves the menu and appears under "Archived". Restore it.
7. **New account** (another email address): the welcome screen opens in the language of the browser. Answer up to the niche, close the tab and sign in again: it continues at the audience. Finish: the dashboard opens, and `/onboarding` leads back to it. An SMM specialist or agency is invited to add a client.
8. **Phone width:** repeat 2 and 7.
9. **AI, needs a working Gemini and the owner's approval for each request:** generate ideas with a brand selected. The history shows the brand's name.

## Checking the calendar on staging
Apply migration `0013` first; until then the page says it is not ready. Nothing here needs an AI request. Steps 1 to 4 need no Instagram.

1. Open "Content calendar". Plan a post for tomorrow: it appears on its day at the right time. Change the time zone: the shown time changes.
2. Open a saved draft and choose "Add to calendar": title, draft and brand are filled in.
3. Plan a post for a time that has passed: it is listed under "Needs your attention". Choose "I posted it".
4. Switch brands, and "All brands". Repeat 1 at phone width and in Uzbek and Russian. Delete the test entries.
5. **Needs the Meta app and the owner's approval, because it makes a real public post:** turn on automatic posting, approve a video for 10 minutes later and wait.

## Checking AutoPilot on staging
Apply migrations `0013` and `0014` first. Steps 1 and 2 cost nothing.

1. Open "AutoPilot" and "Settings": it is off, and turning it on is refused with the reason while something is not set up.
2. Save the direction, days and time without turning it on, at computer and phone width, in all three languages.
3. **Costs money and makes a real public post, so it needs the owner's approval.** Follow [PUBLISHING](PUBLISHING.md#setting-it-up) and [OPERATIONS_LIMITS](OPERATIONS_LIMITS.md#autopilot), set a small daily budget, choose one day within the next 48 hours and turn it on. The topic appears within 10 minutes, and the video afterwards. Watch it in the library before its time; "Turn off AutoPilot" stops the post.

## Checking content quality
The scores come from fixed rules, so opening a page never calls an AI. No migration is needed. Expected scores are for version 2 of the rules ("fix: calibrate the content quality rules"); `74cb434` still has version 1, which gives some good Uzbek posts a low score.

| Page | Steps | Expected | Costs |
|---|---|---|---|
| Saved draft | Save a creator profile first (drafts need one). Drafts → New draft → "Start with a blank draft", paste a sample below, save | Panel "Content quality" beside the editor, above the history; "read as" names the right language; the text is unchanged and there is one version | Free |
| Saved draft with an idea | Save an idea titled "Choyxona oshi siri", choose it under "Related idea", save | "Relevance" appears. With an idea about something else it falls below 70 | Free |
| Edited draft | Delete the last paragraph before the hashtags, save | "Call to action" falls, with a reason and advice | Free |
| Series | New series → "I write it myself". Write a summary for at least one episode, save, go back to the series | Panel under the episodes with "Story coherence". Without any summary there is no panel | Free |
| Episode | Add a scene with narration, save | Panel above the editor. An episode without scenes has none | Free |
| New draft by AI | Drafts → New draft → Generate draft | Panel above the unsaved text | **One paid Gemini request**; ask first. It failed with 503 on staging |
| Phone | Repeat one of them at 375 px | Nothing is cut off and the page does not scroll sideways | Free |

Samples. The first four should have no score below 70 without an idea, and the first two also with the one above. The last one should be weak in the hook (40), the call to action (40) and the hashtags (65).

```text
Choyxonada osh nega boshqacha mazali?

Siri guruchda emas, yog'da. Dumba yog'ini past olovda eriting.

Siz oshga nima qo'shasiz? Izohda yozing!

#osh #palov #retsept
```
```text
Чойхонада ош нега бошқача мазали?

Сири гуручда эмас, ёғда. Думба ёғини паст оловда эритинг.

Сиз ошга нима қўшасиз? Изоҳда ёзинг!

#ош #палов #рецепт
```
```text
Три упражнения от боли в шее

Опустите плечи. Медленно поверните голову.

Запишитесь на консультацию по ссылке в профиле.

#шея #здоровье #упражнения
```
```text
My grandmother kept her cast iron away from soap.

I laughed. Then I ruined three pans.

Book a class through the link in bio.

#castiron #kitchen #cooking
```
```text
Assalomu alaykum hammaga, bu mening sahifam

Bugun havo yaxshi va biz uydamiz.

Hammasi shu edi

#viral #fyp #reels
```

What the rules get wrong, so that a surprise is not taken for a bug:

| Criterion | Can be too high | Can be too low |
|---|---|---|
| Hook | Any question, or a number, in a dull or misleading opening | "Bir bor ekan…" in a tale; an opening of two words |
| Readability | Simple sentences that make no sense | A long quotation or list on one line |
| Language | **Grammar and spelling mistakes are not seen at all** | A Russian text that is mostly brand names |
| Relevance | The words of the idea appear, but the text is about something else | The same idea in other words; a long idea of which the text covers a part |
| Call to action | The verb appears in another sense | A request with a verb that is not in the list, or spelled without қ or oʻ |
| Hashtags | One fitting tag among unrelated ones | Fitting tags that share no word with the text; none at all gives 0 |
| Repetition | The same thought in other words | A refrain on purpose |
| Story coherence | Contradictions between episodes | A character who is only called "she" |

The total is the plain average of the criteria that could be judged. Measured: a good text about the wrong subject gets 30 for relevance and still 90 in total, and 100 if no idea is linked; a text without hook, call to action and hashtags gets 50; the last sample, weak in three criteria, still gets 74, which the panel shows in green. Look at the single criteria first.
