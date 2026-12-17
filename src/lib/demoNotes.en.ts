/** English versions of the demo notes in demoNotes.ts (same structure, links between them in English). */
const GUIDE = `# Notium Visual Guide and Examples

This note is a **visual catalogue and test bench** for every live rendering feature (*Live Preview*), Markdown markup, Callouts, math formulas, diagrams and section links in **Notium**.

Test tags: #guide #markdown #notium #examples

## Quick Index (Links to Internal Sections)

Click any of these section links to scroll there automatically:
- [[#1. Typography and Inline Formatting]]
- [[#2. Lists, Tasks and Quotes]]
- [[#3. Tables and Code Blocks]]
- [[#4. Notium Callouts]]
- [[#5. LaTeX Math]]
- [[#6. Mermaid Diagrams]]
- [[#7. Cross Links and Transclusion]]

---

## 1. Typography and Inline Formatting

Examples of the available text styles:
- **Bold text** using \`**double asterisk**\`
- *Italic text* using \`*single asterisk*\`
- ~~Strikethrough text~~ using \`~~double tilde~~\`
- ==Highlighted text== using \`==double equals==\`
- \`Inline code\` using backticks
- External web link: [Repository and Documentation](https://github.com)

Back to the top: [[#Quick Index (Links to Internal Sections)]]

---

## 2. Lists, Tasks and Quotes

### Bulleted list
- First list item
- Second item with **emphasis** and \`code\`
    - Sub-item indented with \`Tab\`

### Numbered list
1. Initial setup step
2. Creating and organising notes
3. Linking with \`[[Wikilinks]]\`

### Interactive task list (Checklist)
- [x] Live Markdown rendering
- [x] Support for Callouts, Math and Mermaid
- [x] Section links \`[[#Section]]\` and \`[[Note#Section]]\`
- [ ] Try ticking or unticking this box right here

### Standard quote (Blockquote)
> Simplicity is the ultimate sophistication. Your notes always stay in local Markdown files under your control.

---

## 3. Tables and Code Blocks

### Rendered Markdown table
| Element | Syntax | Live rendering |
| --- | --- | --- |
| Bold | \`**text**\` | Yes |
| Internal section | \`[[#Section]]\` | Yes |
| External section | \`[[Note#Section]]\` | Yes |
| Embedding | \`![[Note#Section]]\` | Yes |
| Math | \`$E = mc^2$\` | Yes |

### Code block with a language label and a Copy button
\`\`\`rust
pub fn greeting(name: &str) -> String {
    format!("Hello from Notium, {name}!")
}
\`\`\`

---

## 4. Notium Callouts

Below are **all the supported Callout types**, each with its name and identifier:

> [!note] Note callout (\`[!note]\`)
> Great for general notes, clarifications or extra context inside a document.

> [!info] Info callout (\`[!info]\`)
> Useful to highlight facts, references or the document's status.

> [!tip] Tip / Hint callout (\`[!tip]\` or \`[!hint]\`)
> Use it for shortcuts, good practices or time-saving tricks.

> [!important] Important callout (\`[!important]\`)
> Highlights essential requirements or key points that shouldn't be missed.

> [!success] Success / Check callout (\`[!success]\` or \`[!check]\`)
> Confirms that a procedure, test or validation completed successfully.

> [!warning] Warning callout (\`[!warning]\` or \`[!caution]\`)
> Warns about precautions or delicate changes.

> [!danger] Danger / Error callout (\`[!danger]\`, \`[!error]\` or \`[!bug]\`)
> Points out critical actions, known bugs or risks of data loss.

> [!question] Question / FAQ callout (\`[!question]\` or \`[!faq]\`)
> Perfect for open questions or frequently asked questions.

> [!example] Example callout (\`[!example]\`)
> Shows practical cases or step-by-step demos.

> [!quote] Quote callout (\`[!quote]\`)
> Highlights verbatim quotes from books, articles or authors.

> [!note]- Foldable callout (\`[!note]-\`)
> By adding a \`-\` after the type (\`> [!note]-\`), the callout can be collapsed and expanded by clicking its header.

---

## 5. LaTeX Math

### Inline formulas (Inline Math)
Mass–energy equivalence is $E = mc^2$, Euler's identity relates $\\pi$ and $e$, and the quadratic formula is $x = \\frac{-b \\pm \\sqrt{b^2 - 4ac}}{2a}$.

### Math blocks (\`$$ ... $$\` or \`\`\`math)
$$
\\sum_{i=1}^{n} i^2 = \\frac{n(n+1)(2n+1)}{6}
$$

\`\`\`math
\\int_{0}^{\\infty} e^{-x^2} dx = \\frac{\\sqrt{\\pi}}{2}
\`\`\`

---

## 6. Mermaid Diagrams

### Flowchart (\`flowchart LR\`)
\`\`\`mermaid
flowchart LR
  A["Markdown note"] --> B["Rust extractor"]
  B --> C["SQLite FTS5 index"]
  C --> D["Live Preview"]
\`\`\`

### Sequence diagram (\`sequenceDiagram\`)
\`\`\`mermaid
sequenceDiagram
  User->>Editor: Clicks [[#Section]]
  Editor->>Engine: scrollToHeading()
  Engine->>User: Scrolls to the section
\`\`\`

---

## 7. Cross Links and Transclusion

### Links to sections of the test notes (Lorem Ipsum)
- Go to [[Lorem Ipsum - Part 1#Introduction]]
- Go to [[Lorem Ipsum - Part 1#System Architecture]]
- Go to [[Lorem Ipsum - Part 1#Conclusions]]
- Go to [[Lorem Ipsum - Part 2#Experimental Method]]
- Go to [[Lorem Ipsum - Part 2#Results]]

### Live transclusion (\`![[Note#Section]]\`)
 The **Executive Summary** section of the note **Lorem Ipsum - Part 2** is embedded right below:

![[Lorem Ipsum - Part 2#Executive Summary]]

Back to the start: [[#Quick Index (Links to Internal Sections)]]
`;

const LOREM_1 = `# Lorem Ipsum - Part 1

Test note with long text (*Lorem ipsum*) to check smooth navigation between internal sections (\`[[#Section]]\`) and sections of other notes (\`[[Lorem Ipsum - Part 2#Section]]\`) on both PC and mobile.

Tags: #lorem #test #sections

## Section Index

1. [[#Introduction]]
2. [[#Theoretical Framework]]
3. [[#System Architecture]]
4. [[#Performance Analysis]]
5. [[#Conclusions]]

Direct links to **Lorem Ipsum - Part 2**:
- [[Lorem Ipsum - Part 2#Executive Summary]]
- [[Lorem Ipsum - Part 2#Experimental Method]]
- [[Lorem Ipsum - Part 2#Results]]
- [[Lorem Ipsum - Part 2#Technical Discussion]]

---

## Introduction

Lorem ipsum dolor sit amet, consectetur adipiscing elit. Sed do eiusmod tempor incididunt ut labore et dolore magna aliqua. Ut enim ad minim veniam, quis nostrud exercitation ullamco laboris nisi ut aliquip ex ea commodo consequat.

Duis aute irure dolor in reprehenderit in voluptate velit esse cillum dolore eu fugiat nulla pariatur. Excepteur sint occaecat cupidatat non proident, sunt in culpa qui officia deserunt mollit anim id est laborum.

Curabitur pretium tincidunt lacus. Nulla gravida orci a odio. Nullam varius, turpis et commodo pharetra, est eros bibendum elit, nec luctus magna felis sollicitudin mauris. Integer in mauris eu nibh euismod gravida.

Next section: [[#Theoretical Framework]] · Go to the end: [[#Conclusions]] · Back to [[#Section Index]]

---

## Theoretical Framework

 Pellentesque habitant morbi tristique senectus et netus et malesuada fames ac turpis egestas. Vestibulum tortor quam, feugiat vitae, ultricies eget, tempor sit amet, ante. Donec eu libero sit amet quam egestas semper. Aenean ultricies mi vitae est. Mauris placerat eleifend leo.

Quisque sit amet est et sapien ullamcorper pharetra. Vestibulum erat wisi, condimentum sed, commodo vitae, ornare sit amet, wisi. Aenean fermentum, elit eget tincidunt condimentum, eros ipsum rutrum orci, sagittis tempus lacus enim ac dui.

> [!info] Cross reference
> You can compare this framework with [[Lorem Ipsum - Part 2#Experimental Method]].

Go to [[#System Architecture]] · Back to [[#Section Index]]

---

## System Architecture

Donec non enim in turpis pulvinar facilisis. Ut felis. Praesent dapibus, neque id cursus faucibus, tortor neque egestas augue, eu vulputate magna eros eu erat. Aliquam erat volutpat. Nam dui mi, tincidunt quis, accumsan porttitor, facilisis luctus, metus.

Phasellus ultrices nulla quis nibh. Quisque a lectus. Donec consectetuer ligula vulputate sem tristique cursus. Nam nulla quam, gravida non, commodo a, sodales sit amet, nisi. Pellentesque fermentum dolor. Aliquam quam lectus, facilisis auctor, ultrices ut, elementum vulputate, nunc.

Sed adipiscing ornare risus. Morbi est est, blandit sit amet, sagittis vel, euismod vel, velit. Pellentesque egestas sem. Suspendisse commodo ullamcorper magna.

Go to [[#Performance Analysis]] · See also [[Lorem Ipsum - Part 2#Results]] · Back to [[#Section Index]]

---

## Performance Analysis

Morbi in sem quis dui placerat ornare. Pellentesque odio nisi, euismod in, pharetra a, ultricies in, diam. Sed arcu. Cras consequat. Praesent dapibus, neque id cursus faucibus, tortor neque egestas augue, eu vulputate magna eros eu erat.

Fusce lacinia arcu et nulla. Nulla vitae mauris non felis mollis faucibus. Lorem ipsum dolor sit amet, consectetuer adipiscing elit. Donec odio. Quisque volutpat mattis eros. Nullam malesuada erat ut turpis. Suspendisse urna nibh, viverra non, semper suscipit, posuere a, pede.

Go to [[#Conclusions]] · Back to [[#Section Index]]

---

## Conclusions

Donec nec justo eget felis facilisis fermentum. Aliquam porttitor mauris sit amet orci. Aenean dignissim pellentesque felis. Morbi in sem quis dui placerat ornare. Pellentesque odio nisi, euismod in, pharetra a, ultricies in, diam.

- Jump to the top of this note: [[#Section Index]]
- Jump to [[#Introduction]]
- Keep reading in [[Lorem Ipsum - Part 2#Technical Discussion]]
- Back to [[Notium Visual Guide and Examples#7. Cross Links and Transclusion]]
`;

const LOREM_2 = `# Lorem Ipsum - Part 2

Second test note with *Lorem ipsum* and several sections to check section links in both directions and transclusion.

Tags: #lorem #test #results

## Section Index

1. [[#Executive Summary]]
2. [[#Experimental Method]]
3. [[#Results]]
4. [[#Technical Discussion]]
5. [[#Cross References]]

---

## Executive Summary

Lorem ipsum dolor sit amet, consectetur adipiscing elit. Vivamus luctus urna sed urna ultricies ac tempor dui sagittis. In condimentum facilisis porta. Sed nec diam eu diam mattis viverra. Nulla fringilla, orci ac euismod semper, magna diam porttitor mauris, quis sollicitudin sapien justo in libero.

---

## Experimental Method

Vestibulum mollis mauris enim. Morbi euismod magna ac lorem rutrum elementum. Donec viverra auctor lobortis. Pellentesque eu est a nulla placerat dignissim. Morbi a enim in magna semper bibendum. Etiam scelerisque, nunc ac egestas consequat, odio nibh euismod nulla, eget auctor orci nibh vel nisi.

 Aliquam erat volutpat. Mauris vel neque sit amet nunc gravida congue sed sit amet purus. Quisque lacus quam, egestas ac tincidunt a, lacinia vel velit. Aenean facilisis nulla vitae urna tincidunt congue sed ut dui.

Go to [[#Results]] · See [[Lorem Ipsum - Part 1#Theoretical Framework]] · Back to [[#Section Index]]

---

## Results

Morbi iaculis, mauris non mollis, elit. Curabitur et ligula. Ut molestie a, ultricies porta urna. Vestibulum commodo volutpat a, convallis ac, laoreet enim. Phasellus fermentum in, dolor. Pellentesque facilisis. Nulla imperdiet sit amet magna.

Vestibulum dapibus, mauris nec malesuada fames ac turpis velit, rhoncus eu, luctus et interdum adipiscing wisi. Aliquam erat ac ipsum. Integer aliquam purus. Quisque lorem tortor fringilla sed, vestibulum id, eleifend justo vel bibendum sapien massa ac turpis.

Go to [[#Technical Discussion]] · Compare with [[Lorem Ipsum - Part 1#Performance Analysis]] · Back to [[#Section Index]]

---

## Technical Discussion

Temporibus autem quibusdam et aut officiis debitis aut rerum necessitatibus saepe eveniet ut et voluptates repudiandae sint et molestiae non recusandae. Itaque earum rerum hic tenetur a sapiente delectus, ut aut reiciendis voluptatibus maiores alias consequatur aut perferendis doloribus asperiores repellat.

Sed ut perspiciatis unde omnis iste natus error sit voluptatem accusantium doloremque laudantium, totam rem aperiam, eaque ipsa quae ab illo inventore veritatis et quasi architecto beatae vitae dicta sunt explicabo.

Go to [[#Cross References]] · Back to [[#Section Index]]

---

## Cross References

- [[#Executive Summary]]
- [[#Experimental Method]]
- [[Lorem Ipsum - Part 1#Introduction]]
- [[Lorem Ipsum - Part 1#System Architecture]]
- [[Lorem Ipsum - Part 1#Conclusions]]
- [[Notium Visual Guide and Examples#4. Notium Callouts]]
`;

export const DEMO_EN = {
  guideTitle: "Notium Visual Guide and Examples",
  guide: GUIDE,
  lorem1Title: "Lorem Ipsum - Part 1",
  lorem1: LOREM_1,
  lorem2Title: "Lorem Ipsum - Part 2",
  lorem2: LOREM_2,
};
