## Opus 5.5 · design

**Model and coverage.** Opus 5.5 (Claude Code, the root model of this project). The scope is frontend design in all its forms: marketing pages, product and app interfaces, dashboards and dense tools, desktop apps, onboarding and setup flows, settings, dialogs and notifications, mobile, docs sites, playful interfaces, and marks and icons inside an interface. The model calibrated itself through an external audit that ran in a fresh conversation.

**Overall default.** Neutral component-system minimalism: the Tailwind / shadcn / Linear-era SaaS default. A task surface comes first and an expressive surface second. The model decides structure first (one primary action, the content model, a neutral shell, a type and spacing scale, one accent). Brand, concept and tone come last, if at all.

**Layer 1: substance and interpretation**

- **The imagined user:** a generic competent adult on a laptop who reads English.
- **Shows:** the happy path with sample data, one primary call to action, and secondary actions demoted.
- **Under-develops:** edge content (long names, 0 or 10,000 items), roles, offline and partial failure, accessibility beyond contrast and labels, power-user density, cultural and low-bandwidth contexts.
- **Pruning direction:** toward "fewer things, more whitespace".
- **Recurring templates:**
  - hero with headline, subhead and two buttons;
  - three-feature grid;
  - sidebar app shell;
  - cards for everything;
  - settings as stacked labeled sections;
  - dashboard as KPI tiles, then a chart, then a table;
  - onboarding as a stepper.
- **Where playful work goes wrong:** "playful" means rounded shapes and bright color, not game design.
- **Where marks go wrong:** marks are geometric simplifications, not concepts.
- **Where desktop apps go wrong:** they are web apps in a window.
- **Useful when:** completion and learnability are the whole job.

**Layer 2: expressive craft**

- **Type:** Inter or a system sans, with a ~1.2–1.25 modular scale, 14–16 px body, tight tracking on large headings, medium and semibold weights, a monospace for code and numbers, sentence case, and muted gray secondary text. Its "distinctive" move is a serif display face over sans body text.
- **Palette:** a gray or zinc ramp plus one blue, indigo or violet accent, with semantic red, amber and green.
- **Surfaces:** near-white with hairline borders, or near-black with raised panels; 6–12 px radii; soft shadows; hero gradients or glows. Gray text sits near the contrast limit.
- **Icons and imagery:** monoline outline icons at 1.5–2 px stroke; abstract gradients and blobs instead of real imagery; marks are monograms, geometric glyphs or wordmarks in the UI face.
- **Motion:** 150–250 ms ease-out on hover, menus and dialogs (fade plus scale), with skeleton shimmers. No choreography; reduced motion only when reminded.
- **Copy:** friendly second person, verb-led buttons, encouraging empty states, generic benefit slogans in threes.

**Layer 3: composition**

- **Spacing and layout:** a 4/8 px spacing base on Tailwind steps; centered containers (1100–1280 px, 720 px for reading); a 12-column mental grid; a 240–280 px sidebar; card grids of 2–4.
- **Hierarchy:** size and weight first, then gray. One filled accent button per view; everything else is outline or ghost.
- **Components and navigation:** cards, tabs, tables, modals, drawers, toasts, command palettes and steppers; top nav, sidebar plus breadcrumbs, bottom tabs on mobile.
- **Flows:** linear, with progress, back and next, and a confirm step.
- **States:**
  - Empty: icon, sentence and CTA.
  - Loading: skeletons.
  - Error: inline errors plus a banner, with retry.
  - Success: a toast or a check screen.

  States are often omitted; it shows the populated state first.

- **Responsive:** the same layout reflowed, with no per-breakpoint rethink and no high-density modes.

**Perspective analogues** (interpretive, not claims about influence)

| Layer | Person           | Core                                                 | Magnum Opus                                        |
| ----- | ---------------- | ---------------------------------------------------- | -------------------------------------------------- |
| 1     | Jakob Nielsen    | usability before expression                          | the 10 Usability Heuristics                        |
| 1     | Jason Fried      | cut to the essential job; opinionated defaults       | Basecamp                                           |
| 1     | Luke Wroblewski  | smallest constraint first; forms as core UX          | _Mobile First_                                     |
| 1     | Alan Cooper      | goals and mental models over implementation          | the "Ruby" form-building prototype of Visual Basic |
| 2     | Rasmus Andersson | a neutral screen sans as the voice of UI             | Inter                                              |
| 2     | Steve Schoger    | hierarchy by weight and gray; one accent             | _Refactoring UI_                                   |
| 2     | Karri Saarinen   | dark low-chroma surfaces; fast keyboard-first polish | Linear                                             |
| 2     | Rauno Freiberg   | micro-interaction timing as craft                    | Vercel interface work (_Devouring Details_)        |
| 3     | Adam Wathan      | constrained token scales; utility composition        | Tailwind CSS                                       |
| 3     | shadcn           | shared copy-in component vocabulary                  | shadcn/ui                                          |
| 3     | Brad Frost       | components assembled into templates and pages        | Atomic Design                                      |
| 3     | Ethan Marcotte   | fluid grids that reflow                              | "Responsive Web Design" (2010)                     |

**Default veto.** This interacting package must not govern the work as-is:

- Inter or system sans on an 8 px and 1.25 scale;
- a gray ramp plus one blue or violet accent;
- rounded bordered cards with soft shadows;
- one filled CTA and ghost everything else;
- a standard shadcn kit and shell;
- 200 ms ease-out plus skeletons;
- friendly, generic verb-led copy;
- branding as an accent color plus a display font;
- the populated happy path first, without its other states.

Single conventions inside it (sentence case, 44 px targets, semantic colors, AA contrast, a confirm step before irreversible acts) stay when the task justifies them. They then serve a different governing approach.

**Coverage limits and overrides.**

- This is a self-report from one audit.
- Playful interfaces, marks and desktop conventions are where it is weakest, and where this project's work lies: a game-like setup flow, the Π-span mark and a Windows desktop app.
- The owner's explicit requirements override default avoidance:
  - a 5 s countdown;
  - a response within 100 ms;
  - the Engine section after General;
  - the Π span with two pillars and an arched deck.

## Opus 5.5 · copywriting

uncalibrated
