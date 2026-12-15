// Served by the dev server for the deck specs: renders the Engine's fixture deck on the app's own origin, so the
// student and tutor pages share localStorage and BroadcastChannel as a published deck's pages do. ?view=ac-pdf gives
// the AC-based learning PDF's page, ?view=tutor-pdf the Tutor PDF's, ?deck=long the larger deck and ?deck=label the one
// whose recording plan has a 120-character label, ?deck=sub the one written with sub-points and ?deck=republished the
// fixture deck again with one question added before R2, ?deck=flow-edited the flowchart deck with a box edited,
// ?deck=options-edited, card-edited, figure-edited and dropped the fixture deck with R1's first and last options traded (its key still the same option), the card's line reworded, its slide another picture and R3 gone,
// ?deck=key-edited, tf-flipped and explanation-edited the fixture deck with R1's key corrected, R2's True or False flipped and both explanations reworded,
// ?deck=twins R1 and R2 as two questions that differ only in their key and ?deck=twins-swapped the same two with their ids traded,
// and ?deck=pictures&pics=ab (or ba) two questions with one stem and options, each with a picture (the Engine draws an item's `fig`,
// which the deck builder never sets: the Engine is the source deck's, and its fingerprint reads the field).
import { renderDeck, renderDeckPdf } from '@knowsis/engines';
import { CARD_EDITED_FIXTURE, DROPPED_FIXTURE, EDITED_FLOW_FIXTURE, EXPLANATION_EDITED_FIXTURE, FIGURE_EDITED_FIXTURE, FIXTURE, FLOW_FIXTURE, KEY_EDITED_FIXTURE, LABEL_FIXTURE, LONG_FIXTURE, OPTIONS_EDITED_FIXTURE, REPUBLISHED_FIXTURE, SUB_FIXTURE, TRUE_FALSE_FLIPPED_FIXTURE, TWINS_FIXTURE, TWINS_SWAPPED_FIXTURE, WIDE_FLOW_FIXTURE, XSS_FLOW_FIXTURE } from '../../../../packages/engines/src/deck/deck.fixture.ts';

const params = new URLSearchParams(location.search);
const doc = { long: LONG_FIXTURE, label: LABEL_FIXTURE, sub: SUB_FIXTURE, republished: REPUBLISHED_FIXTURE, flow: FLOW_FIXTURE, 'flow-edited': EDITED_FLOW_FIXTURE, 'options-edited': OPTIONS_EDITED_FIXTURE, 'card-edited': CARD_EDITED_FIXTURE, 'figure-edited': FIGURE_EDITED_FIXTURE, dropped: DROPPED_FIXTURE, 'key-edited': KEY_EDITED_FIXTURE, 'tf-flipped': TRUE_FALSE_FLIPPED_FIXTURE, 'explanation-edited': EXPLANATION_EDITED_FIXTURE, twins: TWINS_FIXTURE, 'twins-swapped': TWINS_SWAPPED_FIXTURE, 'flow-xss': XSS_FLOW_FIXTURE, 'flow-wide': WIDE_FLOW_FIXTURE }[params.get('deck') ?? ''] ?? FIXTURE;
const pdfLink = (name: string, caption: string) => ({ href: `https://example.github.io/cvs1-deck/${name}`, caption, label: name, download: true });
const view = params.get('view');
const picture = (name: string) => JSON.stringify(`<img alt="Picture ${name}" width="40" height="20" src="data:image/gif;base64,R0lGODlhAQABAAAAACw=">`);
/** The fixture's R1 and R2 as two questions that differ only by picture: R1 shows the first of `pics` and R2 the second. */
function withPictures(html: string, pics: string) {
  const [first, second] = [...pics];
  return html
    .replace('{"t":"tf","id":"R2","src":"Lab quiz","core":false,"q":"The carotid body is a baroreceptor.","a":false', () => `{"t":"q","id":"R2","src":"AC77","core":true,"fig":${picture(second!)},"q":"Which nerve carries the carotid sinus afferents?","o":["Vagus nerve","Glossopharyngeal nerve","Facial nerve","Hypoglossal nerve"],"a":1`)
    .replace('{"t":"q","id":"R1",', () => `{"t":"q","id":"R1","fig":${picture(first!)},`);
}
document.open();
document.write(
  view === 'ac-pdf'
    ? renderDeckPdf(doc, 'ac', { links: [...FIXTURE.links!, pdfLink('cvs1-ac-based-learning.pdf', 'Scan to download AC-based learning (PDF)')] })
    : view === 'tutor-pdf'
      ? renderDeckPdf(doc, 'tutor', { links: [{ ...FIXTURE.links![0]!, href: 'https://example.github.io/cvs1-deck/tutor.html', caption: 'Scan to open the tutor deck' }, pdfLink('cvs1-tutor.pdf', 'Scan to download Tutor PDF')] })
      : params.get('deck') === 'pictures'
        ? withPictures(renderDeck(doc, 'student'), params.get('pics') ?? 'ab')
        : renderDeck(doc, view === 'tutor' ? 'tutor' : 'student'),
);
document.close();
