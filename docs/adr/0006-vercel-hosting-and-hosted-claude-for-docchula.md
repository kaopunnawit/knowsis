# Vercel hosting, and hosted Claude for Docchula members

Status: proposed on 7 Dec 2026, accepted in part on 8 Dec 2026. It amends ADR 0001.

Amended on 16 Dec 2026, by the owner: the hosted-key proxy is now for everyone on `knowsis.vercel.app`, with no code and no sign-in, and it runs Claude only. Judge mode, with its code and its 12-hour session, is removed, and so is the Gemini relay. On the website every Role of Automatic runs on Claude through Knowsis's Anthropic key, even for a person who saved their own keys or a named Preset: those stay saved on the device and are not used there. The function relays only the Claude models that the Roles and fallbacks of Automatic use on Anthropic, a test derives that list from what Automatic picks on Anthropic, and the Studio learns that the site runs this from `GET /api/hosted`. The Knowsis App's Studio has no such `/api`, so its Companion passes the two routes on to the website, and Knowsis's Claude runs in the App only while the person has connected nothing of their own (ADR 0007). This reverses the rejection of "A proxy for everyone" below. The cost is capped by a spend limit that the owner sets on the Claude Console workspace of the key, and the code has no cap of its own. The reason is that a pitch judge or a student should make a handout in a minute with nothing to connect, and the common user has no key. What is lost: every user's material goes through Knowsis's function and onto the owner's bill (nothing is stored, and the log holds the model, the status and the time, never a body); the website's fact-check is Claude checking Claude, so ADR 0004's same-family warning shows there; a Lecture link on the website needs the Knowsis App, which transcribes on the person's computer, because no Gemini relay is left to watch a link; a file over about 4 MB still stops, since Vercel refuses a larger request; and when the spend limit is reached, everyone on the website is stopped until it resets or the owner raises it.

- **Accepted and built:** Vercel hosting (the Studio has been served from `knowsis.vercel.app` since 7 Dec, and GitHub Pages is off), and the hosted-key proxy. The proxy shipped as judge mode (#197, #198): a code gives a 12-hour session, it covers Claude and Gemini, and it allows only the Balanced Preset's models.
- **Still proposed:** Docchula Google sign-in, and large PDFs through Vercel Blob. Judge mode stops at 4.4 MB instead. Plan: [docs/plans/2026-12-07-vercel-docchula.md](../plans/2026-12-07-vercel-docchula.md).

Knowsis Studio is served by Vercel instead of GitHub Pages, so the repository can be private while the Studio stays public. Everyone keeps using their own keys from the browser, as ADR 0001 decided. The one exception is a member who signs in with a verified Google account at `docchula.com`. Their Claude requests go through a Vercel Function that holds the owner's Claude Console API key and passes each request on as a new request. The function stores nothing about the member's work. Large PDFs pass through Vercel Blob for seconds on their way to Anthropic's Files API, and the Job deletes them when planning ends.

## Considered options

- Keep GitHub Pages and stay public. This was rejected because the owner wants the repository private, and GitHub Free serves no Pages site from a private repository.
- Share the owner's Claude Max plan. This is not allowed: Anthropic's terms forbid routing requests through Free, Pro or Max plan credentials on behalf of other users. The hosted quota is a Developer API key, billed per token.
- A proxy for everyone. This was rejected because it would put every user's material on the owner's bill and through the owner's server, which ADR 0001 set out to avoid.

## Consequences

- The owner pays for members' Claude use. A monthly spend limit and rate limits on the Claude Console workspace cap it. For the pitch, the owner chose to set no limit (7 Dec), because only judges get the code.
- Members' lecture slides and past papers pass through Knowsis's function. Bodies are never logged.
- ADR 0002 still holds: no subscription login is used inside Knowsis. ADR 0004 still holds: the Docchula Preset's verifier is Gemini, from another family.
- Browser storage belongs to one site. Jobs and keys saved at `kaopunnawit.github.io/knowsis` do not appear at the new address. That address first redirected (#195), and then GitHub Pages was turned off (#202), so the Studio there can no longer export them. Before the pitch, few people besides the owner had used it.
