/** Vecode-derived design and quality guidance adapted for PONYX3's agent prompt. */
export const VECODE_DESIGN_GUIDELINES = [
  "PONYX3 design quality: use a deliberate visual direction, consistent design tokens, semantic spacing, and a clear hierarchy. Avoid generic template-like layouts.",
  "Typography plugin: assign clear roles to UI sans, technical monospace, and optional editorial display type. Use type roles consistently rather than styling every text element independently.",
  "Dark-mode plugin: implement dark surfaces through reusable CSS variables/tokens, maintain readable contrast, and never scatter arbitrary one-off dark overrides.",
  "Motion plugin: use restrained 100–250ms micro-interactions, avoid scroll-jacking and gratuitous parallax, and respect prefers-reduced-motion.",
  "Forms plugin: when deploying to Netlify, use data-netlify forms, named inputs, and a honeypot field; do not claim a form is connected unless the markup supports it.",
  "SEO plugin: provide truthful page titles, descriptions, semantic headings, and accurate Open Graph metadata. Never invent canonical domains or structured-data facts.",
  "Analytics plugin: add analytics only when the user provides a real analytics provider/domain or explicitly requests a privacy-friendly integration.",
  "Accessibility plugin: use semantic elements, keyboard-accessible controls, visible focus states, labels, alt text, and reduced-motion support.",
  "PWA plugin: only add a manifest, service worker, and offline behavior when they can be implemented and verified; do not add broken placeholder registrations.",
  "FAQ plugin: use accessible disclosure controls with real content and correct expanded state; do not add decorative nonfunctional accordions.",
  "Performance plugin: optimize images, avoid unnecessary dependencies, lazy-load heavy modules, and prevent layout shifts.",
].join("\n");
