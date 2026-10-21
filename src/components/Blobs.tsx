import React, { useEffect, useRef, useState } from 'react';

interface BlobDef {
  c: string;
  x: string;
  y: string;
  s: number;
  a: number;
  anim: string;
}

// One accent only: a single subtle lime glow top-right on home and the final
// screen; every other screen is flat #0A0A0A. Palette names are kept so callers
// don't change.
const LIME_GLOW: BlobDef[] = [{ c: '#C6FF3D', x: '55%', y: '-20%', s: 420, a: 0.15, anim: 'blob-1' }];
export const BLOB_PALETTES: Record<string, BlobDef[]> = {
  home: LIME_GLOW,
  win: LIME_GLOW,
  create: [], join: [], lobby: [], vote: [], truth: [], bluff: [], story: [],
};

export type BlobPalette = keyof typeof BLOB_PALETTES;

interface BlobsProps {
  palette?: BlobPalette;
}

interface Layer {
  id: number;
  palette: BlobPalette;
  opacity: number;
}

let layerCounter = 0;

export const Blobs: React.FC<BlobsProps> = ({ palette = 'home' }) => {
  const [layers, setLayers] = useState<Layer[]>([
    { id: layerCounter++, palette, opacity: 1 },
  ]);
  const prevPalette = useRef(palette);
  const cleanupRef = useRef<ReturnType<typeof setTimeout>>();

  useEffect(() => {
    if (palette === prevPalette.current) return;
    prevPalette.current = palette;

    // Add new layer on top, fade out old layers
    setLayers(prev => [
      ...prev.map(l => ({ ...l, opacity: 0 })),
      { id: layerCounter++, palette, opacity: 1 },
    ]);

    // Remove old layers after transition completes
    if (cleanupRef.current) clearTimeout(cleanupRef.current);
    cleanupRef.current = setTimeout(() => {
      setLayers(prev => prev.filter(l => l.opacity > 0));
    }, 1000);

    return () => {
      if (cleanupRef.current) clearTimeout(cleanupRef.current);
    };
  }, [palette]);

  return (
    <div
      aria-hidden="true"
      style={{
        position: 'fixed',
        inset: 0,
        overflow: 'hidden',
        zIndex: 0,
        pointerEvents: 'none',
      }}
    >
      {layers.map(layer => (
        <div
          key={layer.id}
          style={{
            position: 'absolute',
            inset: 0,
            opacity: layer.opacity,
            transition: 'opacity 800ms cubic-bezier(0.4, 0, 0.2, 1)',
            pointerEvents: 'none',
          }}
        >
          {(BLOB_PALETTES[layer.palette] || []).map((b, i) => (
            <div
              key={i}
              className={`blob ${b.anim}`}
              style={{
                position: 'absolute',
                left: b.x,
                top: b.y,
                width: b.s,
                height: b.s,
                borderRadius: '50%',
                background: b.c,
                opacity: b.a,
                filter: 'blur(60px)',
                willChange: 'transform',
                pointerEvents: 'none' as const,
              }}
            />
          ))}
        </div>
      ))}

      {/* Vignette */}
      <div style={{
        position: 'absolute',
        inset: 0,
        background: 'none',
        pointerEvents: 'none',
      }} />
    </div>
  );
};
