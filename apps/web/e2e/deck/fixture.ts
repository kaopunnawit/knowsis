// Served by the dev server for the deck specs: renders the Engine's fixture deck on the app's own origin, so the
// student and tutor pages share localStorage and BroadcastChannel as a published deck's pages do. ?view=ac-pdf gives
// the AC-based learning PDF's page, ?view=tutor-pdf the Tutor PDF's, ?deck=long the larger deck and ?deck=label the one
// whose recording plan has a 120-character label, ?deck=sub the one written with sub-points and ?deck=republished the
// fixture deck again with one question added before R2, ?deck=flow-edited the flowchart deck with a box edited.
import { renderDeck, renderDeckPdf } from '@knowsis/engines';
import { EDITED_FLOW_FIXTURE, FIXTURE, FLOW_FIXTURE, LABEL_FIXTURE, LONG_FIXTURE, REPUBLISHED_FIXTURE, SUB_FIXTURE, WIDE_FLOW_FIXTURE, XSS_FLOW_FIXTURE } from '../../../../packages/engines/src/deck/deck.fixture.ts';

const params = new URLSearchParams(location.search);
const doc = { long: LONG_FIXTURE, label: LABEL_FIXTURE, sub: SUB_FIXTURE, republished: REPUBLISHED_FIXTURE, flow: FLOW_FIXTURE, 'flow-edited': EDITED_FLOW_FIXTURE, 'flow-xss': XSS_FLOW_FIXTURE, 'flow-wide': WIDE_FLOW_FIXTURE }[params.get('deck') ?? ''] ?? FIXTURE;
const pdfLink = (name: string, caption: string) => ({ href: `https://example.github.io/cvs1-deck/${name}`, caption, label: name, download: true });
const view = params.get('view');
document.open();
document.write(
  view === 'ac-pdf'
    ? renderDeckPdf(doc, 'ac', { links: [...FIXTURE.links!, pdfLink('cvs1-ac-based-learning.pdf', 'Scan to download AC-based learning (PDF)')] })
    : view === 'tutor-pdf'
      ? renderDeckPdf(doc, 'tutor', { links: [{ ...FIXTURE.links![0]!, href: 'https://example.github.io/cvs1-deck/tutor.html', caption: 'Scan to open the tutor deck' }, pdfLink('cvs1-tutor.pdf', 'Scan to download Tutor PDF')] })
      : renderDeck(doc, view === 'tutor' ? 'tutor' : 'student'),
);
document.close();
