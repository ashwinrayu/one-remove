# One Remove — Local Gemini & Veo Watermark Remover

> **100% client-side, zero-upload visible watermark remover for Gemini images and Google Veo videos.**
> All image unblending, Veo 3 text delogo reconstruction, and WebCodecs video encoding run directly in your browser. Zero bytes leave your device.

## Capabilities

- **Image Watermark Remover**:
  - Supports PNG, JPEG, and WebP.
  - Official Gemini fixed-pixel corner layouts (`48×48 @ 32px`, `96×96 @ 64px`) and adaptive inset presets with 2-stage coarse-to-fine 1px alignment.
  - **Reverse alpha** mathematical unblending (`original = (observed - watermark × α) / (1 - α)`) + **Delogo patch** fallback for JPEG-compressed or clipped bright backgrounds.
  - Interactive before/after comparison slider and 3x magnified alignment reticle.
- **Video Watermark Remover (Veo 3 & Gemini Flow)**:
  - Supports MP4, WebM, and MOV via WebCodecs + Mediabunny.
  - **Veo 3 text logo ("Veo")** boundary-interpolated delogo mode + **Veo / Flow sparkle** auto-aligned reverse alpha mode.
  - Instant cached-frame preview with zoomed corner verification and lossless audio passthrough.

## Scope & Transparency

One Remove operates exclusively on visible corner watermark pixels. It does not remove invisible watermarks (such as SynthID) or alter platform AI classifiers.

## Development

```bash
npm install
npm run dev
npm test
npm run build
```

Crafted by [AR One Studios](https://aronestudios.vercel.app/).
