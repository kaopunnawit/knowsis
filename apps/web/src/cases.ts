import { CaseDoc } from '@knowsis/core';
import { type CasePresenter, renderCase, renderCasePdf } from '@knowsis/engines';
import { type CaseJob, caseDoc } from '@knowsis/pipelines';
import type { SiteFile } from './publish.ts';

export const PREVIEW_ADDRESS = 'https://preview.knowsis.invalid/';

/** The site address embedded in QR codes: the published Pages URL when live, else a safe preview placeholder. */
export function caseAddress(job: CaseJob): string {
  const raw = job.published?.url;
  if (!raw) return PREVIEW_ADDRESS;
  const normalized = raw.endsWith('/') ? raw : `${raw}/`;
  return CaseDoc.shape.address.safeParse(normalized).success ? normalized : PREVIEW_ADDRESS;
}

/** A case view as one self-contained page: the preview's page, which a file can carry as it is. */
export const casePage = (job: CaseJob, view: 'student' | 'tutor'): string => renderCase(caseDoc(job, caseAddress(job)), view);

/** A case view as a page address to open or frame. */
export function caseUrl(job: CaseJob, view: 'student' | 'tutor'): string {
  return URL.createObjectURL(new Blob([casePage(job, view)], { type: 'text/html' }));
}

/** Printable hand-in PDF HTML with every answer open and optional PDF-only presenter details on the cover. */
export function casePdfHtml(job: CaseJob, presenter: CasePresenter): string {
  return renderCasePdf(caseDoc(job, caseAddress(job)), presenter);
}

/** Checks a saved hand-in PDF's byte size against the course's MB limit. */
export function checkCasePdfSize(bytes: number, limitMb: number): { ok: boolean; actualMb: number; limitMb: number; message: string } {
  const actualMb = bytes / (1024 * 1024);
  if (!Number.isFinite(limitMb) || limitMb <= 0) {
    return { ok: false, actualMb, limitMb, message: 'Enter a course size limit above 0 MB.' };
  }
  const ok = bytes <= limitMb * 1024 * 1024;
  return {
    ok,
    actualMb,
    limitMb,
    message: ok
      ? `${actualMb.toFixed(2)} MB — within the ${limitMb} MB course limit.`
      : `${actualMb.toFixed(2)} MB is over the ${limitMb} MB course limit. Print again at lower quality or trim slides.`,
  };
}

/** The default GitHub repository name for a case: its previous repo when republishing, else an ASCII slug. */
export function caseRepoName(job: CaseJob): string {
  if (job.published) return new URL(job.published.url).pathname.split('/')[1] || 'case-presentation';
  const ascii = (job.plan?.title ?? job.course).toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60);
  return ascii ? `${ascii}-case` : 'case-presentation';
}

/** Published site files: student deck (with per-slide QR codes pointing at the published URL) and tutor view. Never carries personal details. */
export function caseSiteFiles(job: CaseJob): SiteFile[] {
  const doc = caseDoc(job, caseAddress(job));
  return [
    { path: 'index.html', content: renderCase(doc, 'student') },
    { path: 'tutor.html', content: renderCase(doc, 'tutor') },
  ];
}
