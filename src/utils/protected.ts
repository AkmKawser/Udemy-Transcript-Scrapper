/** Copy protected (DRM) videos: their pictures are never taken, and the user is told. */
export const PROTECTED_MESSAGE = 'This video is copy protected, so its slides cannot be captured.';

export const isProtectedError = (err: unknown) => String(err).includes(PROTECTED_MESSAGE);

export const protectedNotice = (count: number | undefined) =>
  count
    ? `This course is copy protected: pictures cannot be taken from ${count} video(s). Transcripts and resources are still saved.`
    : '';
