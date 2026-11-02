/** A quality warning the user accepted with "Use anyway" (FR-B-06). Page numbers are added at send time. */
export type QualityFinding = { reason: string; metric?: number };

/** One captured page held in memory on the capture screen until it is queued for upload. */
export type PageItem = {
  id: string;
  file: File;
  /** Object URL for the thumbnail and the zoom viewer. */
  url: string;
  findings: QualityFinding[];
};

export const MAX_PAGES = 4;
