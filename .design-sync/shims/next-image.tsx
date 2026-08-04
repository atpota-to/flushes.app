// Host shim for `next/image` — see .design-sync/tsconfig.bundle.json.
//
// Same rationale as next-link: the real component needs Next's image
// optimisation endpoint and reads `process.env.__NEXT_IMAGE_OPTS` at import
// time. Neither exists here.
//
// The one wrinkle is `src="/flushes-roll.png"`. A root-relative public/ path
// resolves to nothing once these components are rendered inside a design, so
// the referenced asset is inlined as a data URI at build time (esbuild's
// `.png: dataurl` loader). It is 22 KB — small enough that inlining beats
// shipping a loose file whose path we cannot guarantee.

import React from 'react';
import rollPng from '../../public/flushes-roll.png';

// Every root-relative public/ asset the synced components reference. If a
// component starts using another one, add it here — an unmapped path falls
// through to the raw string and will 404 in a design.
const PUBLIC_ASSETS: Record<string, string> = {
  '/flushes-roll.png': rollPng,
};

type StaticImport = { src: string; width?: number; height?: number };

export type ImageProps = Omit<React.ImgHTMLAttributes<HTMLImageElement>, 'src'> & {
  src: string | StaticImport;
  alt?: string;
  width?: number | string;
  height?: number | string;
  fill?: boolean;
  // Accepted and ignored: optimisation hints with no meaning without the
  // Next image server.
  priority?: boolean;
  quality?: number;
  loader?: unknown;
  placeholder?: string;
  blurDataURL?: string;
  unoptimized?: boolean;
};

const Image = React.forwardRef<HTMLImageElement, ImageProps>(function Image(
  { src, alt, width, height, fill, priority, quality, loader, placeholder, blurDataURL, unoptimized, style, ...rest },
  ref,
) {
  const raw = typeof src === 'string' ? src : src?.src ?? '';
  const resolved = PUBLIC_ASSETS[raw] ?? raw;

  // `fill` means "cover the positioned ancestor" — reproduce it, because
  // components that use it have no width/height of their own and would
  // otherwise collapse.
  const fillStyle: React.CSSProperties = fill
    ? { position: 'absolute', inset: 0, width: '100%', height: '100%', objectFit: 'cover' }
    : {};

  return (
    <img
      ref={ref}
      src={resolved}
      alt={alt ?? ''}
      width={fill ? undefined : width}
      height={fill ? undefined : height}
      style={{ ...fillStyle, ...style }}
      {...rest}
    />
  );
});

export default Image;
