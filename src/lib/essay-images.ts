const maxEssayImageWidth = 1376;

export const essayImageWidths = [384, 768, 1160, maxEssayImageWidth];
export const essayImageSizes = "(min-width: 48rem) 43rem, calc(100vw - 3rem)";

export const essayImageWidth = (sourceWidth: number) =>
  Math.min(sourceWidth, maxEssayImageWidth);
