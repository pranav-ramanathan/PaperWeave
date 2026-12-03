# Pages spike P03: the fonts TeX used, as web fonts with TeX's kerns

Question: can Pages draw a paper in the fonts its PDF was set in, with the same advance widths and kerns TeX used, using only what the TeX image and this repository already hold? And may we serve those fonts?

Run on 2026-12-03 with `scripts/pages/fonts-spike.ts` against the image `pw-probe165-tex` (Debian 12.15, TeX Live 2022), with no network. Nothing was installed or downloaded.

## Answer

**Go.** Every text font the 16 papers embed can be served as a web font whose advances, kerns and ligatures equal the `.tfm` TeX used, and **nothing has to be added to the image**.

- **54 of the 64 text faces are already in the image as OpenType**: 20 as the same font (Latin Modern, TeX Gyre, newtx text, Inconsolata) and 34 as a twin family (Computer Modern as Latin Modern, Times and Courier as TeX Gyre Termes and Cursor).
- **The other 10 are Type 1 only and can be converted** with pdf.js (already in the repository) plus about 200 lines of table writing. Shown on Linux Libertine and five more fonts.
- **The font file alone is not enough.** A twin's kerns are not TeX's (Times: 13 of 642 pairs agree), a few advances differ, and fonts join letters TeX does not. The service must write TeX's advances, kerns and ligatures from the `.tfm` into the font. Done that way, every family measured in Chromium is within 0.01 pt on every character and every kern pair, bar six pairs in one font (below).
- **The 43 maths fonts are not needed**: Pages draws maths with KaTeX.
- **Licences**: Latin Modern, TeX Gyre, newtx text, Inconsolata and Linux Libertine allow it, with notices. Three small families are GPL with an exception that covers PDF only; the recommendation is not to convert and share those.

## Recommendation for D4, for the owner to sign

1. **Share across papers**, as WOFF2 made from files already in the image, with TeX's metrics written in:
   - Latin Modern, for itself and for Computer Modern text;
   - TeX Gyre Termes, Heros, Cursor and Pagella, for themselves and for Times, Helvetica, Courier and Palatino;
   - TeX Gyre Termes X (newtx text) and Inconsolata;
   - Linux Libertine and Biolinum, converted from their Type 1 files.
2. **Give each served font a new name and a notice** that says it is a modified copy, what was changed (format, metrics tables) and where the original is. Keep the original copyright and licence text in the font, and list the fonts and licences on one page of the app. The licences ask for this (quoted below).
3. **Do not convert and share the GPL-only files**: URW's own Type 1 files (only Dingbats is needed, the rest have TeX Gyre twins), CM-Super (used here for a few symbols only) and the txfonts typewriter. For those, Pages uses the PDF's own embedded subset, as the PDF pane does today, and says "approximate fonts".
4. **A paper's own uploaded fonts are never shared**: served only to that paper's members, from the PDF's subset. Their licence is the authors' matter.
5. **No change to the TeX image.** Size change: 0 bytes.

This is a reading of the files' notices, not legal advice. Point 3 is the cautious reading; the GPL does allow redistribution, and the owner may choose to serve those three as well.

## How it was run

```
node scripts/pages/fonts-spike.ts --work <folder>      # 3 min 48 s from nothing; --reuse keeps builds
```

| Step                                                                                                                         | Tool                                                                                                                             | Where it comes from                                                       |
| ---------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------- |
| Build the 10 fixtures and the 6 corpus papers, read which font files each PDF embeds                                         | `latexmk`, the end of each log, pdf.js for fonts the log does not name                                                           | the image; `pdfjs-dist` in the repository                                 |
| Read every glyph's name, advance and code point, for the 107 embedded Type 1 files and all 1,836 OpenType and TrueType files | LuaTeX's font loader (`texlua`)                                                                                                  | the image (`texlive-binaries`)                                            |
| TeX's own widths, kerns and ligatures                                                                                        | `tftopl`, `vftovp`, `pdftex.map`, the `.enc` files                                                                               | the image                                                                 |
| Wrap a font as WOFF2                                                                                                         | Brotli from Node's `zlib`, 60 lines                                                                                              | Node                                                                      |
| Write advances (`hmtx`), kerns (`GPOS`), ligatures (`GSUB`), code points (`cmap`)                                            | 200 lines in the script                                                                                                          | none                                                                      |
| Type 1 to OpenType                                                                                                           | pdfTeX embeds the whole font in a one-page PDF; pdf.js converts it, as it does to draw any PDF; `t1disasm` gives the glyph order | the image (`t1utils` is a dependency of `texlive-binaries`); `pdfjs-dist` |
| Measure in a browser                                                                                                         | Chromium through Playwright, canvas text width at 1000 px (1 px = 1/1000 em)                                                     | the repository's test browser                                             |

All limits below are stated at 10 pt, where 0.01 pt is one unit of a 1000-unit em.

## What the papers embed

16 papers embed **107 Type 1 files and no bitmap font**. One paper is XeLaTeX and embeds 6 OpenType fonts straight from the image. 24 more fonts sit inside included figures; they are pictures and need nothing.

"File as it is" compares each character of each `.tfm` with the advance in the OpenType file where there is one, otherwise in the Type 1 file. The last two rows are families the font service task names that no paper here uses.

| Family                          | Files | Papers | Web font from                                   | Characters within 0.01 pt of the `.tfm`, file as it is | Characters that differ or are not found                                                                                                                                                                                                                                                     |
| ------------------------------- | ----- | ------ | ----------------------------------------------- | ------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Computer Modern (text)          | 27    | 11     | OpenType in the image, twin family              | 3400 of 3456 (max 0.3718 pt)                           | `quotedblright` `quotedblleft` `dotlessj` `visiblespace`                                                                                                                                                                                                                                    |
| Computer Modern and AMS (maths) | 24    | 11     | not needed (maths: KaTeX draws it); convertible | 3026 of 3026 (max 0.0099 pt)                           |                                                                                                                                                                                                                                                                                             |
| Inconsolata (zi4)               | 2     | 1      | OpenType in the image                           | 489 of 489 (max 0 pt)                                  |                                                                                                                                                                                                                                                                                             |
| Linux Libertine and Biolinum    | 6     | 2      | converted from the Type 1 file                  | 2469 of 2469 (max 0 pt)                                |                                                                                                                                                                                                                                                                                             |
| newtx Libertine maths           | 4     | 1      | not needed (maths: KaTeX draws it); convertible | 515 of 519 (max 0 pt)                                  | `uni019B.bar` `comma` `uni019B`                                                                                                                                                                                                                                                             |
| newtx and txfonts (maths)       | 8     | 4      | not needed (maths: KaTeX draws it); convertible | 1373 of 1379 (max 0 pt)                                | `uni2040` `arrowdblbothv` `hyphen` `plus`                                                                                                                                                                                                                                                   |
| newtx text (TeX Gyre Termes X)  | 4     | 2      | OpenType in the image                           | 635 of 635 (max 0 pt)                                  |                                                                                                                                                                                                                                                                                             |
| St Mary Road (maths)            | 2     | 1      | not needed (maths: KaTeX draws it); convertible | 254 of 256 (max 0.0048 pt)                             | `shortleftarrow`                                                                                                                                                                                                                                                                            |
| txfonts typewriter              | 1     | 1      | convertible; held back for its licence          | 134 of 134 (max 0 pt)                                  |                                                                                                                                                                                                                                                                                             |
| URW Nimbus Mono (Courier)       | 3     | 3      | OpenType in the image, twin family              | 686 of 687 (max 0.52 pt)                               | `trademark`                                                                                                                                                                                                                                                                                 |
| URW Nimbus Roman (Times)        | 4     | 4      | OpenType in the image, twin family              | 907 of 916 (max 1.2401 pt)                             | `mu` `minus` `trademark` `logicalnot` `exclamdown`                                                                                                                                                                                                                                          |
| URW Dingbats                    | 1     | 1      | convertible; held back for its licence          | 186 of 186 (max 0 pt)                                  |                                                                                                                                                                                                                                                                                             |
| CM-Super                        | 2     | 2      | convertible; held back for its licence          | 254 of 256 (max 0.0098 pt)                             | `zerooldstyle`                                                                                                                                                                                                                                                                              |
| Latin Modern (text)             | 13    | 3      | OpenType in the image                           | 4688 of 4707 (max 0.0051 pt)                           | `Germandbls` `twelveudash` `zero.taboldstyle` `born` `tildelow` `mu`                                                                                                                                                                                                                        |
| Latin Modern (maths)            | 5     | 3      | not needed (maths: KaTeX draws it); convertible | 637 of 642 (max 0.0098 pt)                             | `arrowdblbt` `tie` `greaterorequalslant`                                                                                                                                                                                                                                                    |
| TeX Gyre                        | 1     | 1      | OpenType in the image                           | 255 of 256 (max 0 pt)                                  | `Germandbls`                                                                                                                                                                                                                                                                                |
| URW Nimbus Sans (Helvetica)     | 1     | none   | OpenType in the image, twin family              | 222 of 229 (max 1.3601 pt)                             | `Lslash` `lslash` `dotlessi` `exclamdown` `mu` `questiondown` `oslash`                                                                                                                                                                                                                      |
| URW Palladio (Palatino)         | 1     | none   | OpenType in the image, twin family              | 202 of 229 (max 3.9799 pt)                             | `dotaccent` `fraction` `minus` `parenleft` `parenright` `asterisk` `plus` `slash` `less` `equal` `greater` `bracketleft` `backslash` `bracketright` `i` `braceleft` `bar` `braceright` `ellipsis` `perthousand` `bullet` `logicalnot` `plusminus` `mu` `periodcentered` `multiply` `divide` |

- **Served from OpenType already in the image: 54 text faces.** 20 are the same font under the same PostScript name; 34 have a twin.
- **Converted: 10 text faces** have no OpenType file with their name or metrics in the image (6 Linux Libertine and Biolinum, 2 CM-Super, 1 txfonts typewriter, 1 Dingbats). Four of them were converted and measured (Libertine, Biolinum, CM-Super, the txfonts typewriter), and Times and Computer Modern too, to set beside their twins.
- **Not servable: none for technical reasons.** No bitmap font arises in the image (it has CM-Super and Latin Modern); the probe's bitmap case came from a TeX without `lmodern`. Four files are held back for their licence (point 3 above).
- "Not found" are glyph names the OpenType file spells differently (`Germandbls`, `visiblespace`: fixed with two aliases) or does not have; none of them is a letter or digit.
- The image has only four Libertine OpenType files, none a text face used here (`LinBiolinum_RBO.otf` has Biolinum Bold's advances but is the oblique).

The table of all 107 files is at the end.

## Advances against `tftopl`

The file-level numbers are in the table above. The findings:

- **Same-font files agree as they are**: Latin Modern, TeX Gyre Heros, newtx text and Inconsolata have no character more than 0.0051 pt off.
- **Twins need a few advances from the `.tfm`.**
  - Computer Modern as Latin Modern: `quotedblleft` and `quotedblright` are 0.24 to 0.37 pt narrower in every face, `dotlessj` 0.25 pt in the italics. Everything else is within 0.01 pt.
  - Times as TeX Gyre Termes: `mu` (0.9 to 1.24 pt), `trademark`, `minus`, `logicalnot`, `exclamdown` in some faces; 9 of 916 characters.
  - Palatino as TeX Gyre Pagella: 27 of 229, brackets and maths signs mostly.
- **The Type 1 file is not the authority either**: URW's Helvetica file differs from its own `.tfm` on 7 characters (`degree` by 2.06 pt). The `.tfm` is what TeX measured with, so it is what the service writes.
- Rounding: OpenType advances are whole units, so a character can be 0.005 pt off per 10 pt of size. At 17 pt that is 0.009 pt; above 20 pt it passes 0.01 pt.

## In the browser: web fonts with TeX's kerns

One regular face per family, wrapped as WOFF2, loaded in Chromium and measured. "As it is" is the font file untouched. "With TeX's metrics" has the `.tfm`'s advances, kerns and ligatures written in.

- **Advances**: characters of the `.tfm` within 0.01 pt.
- **Kerns**: pairs the `.tfm` kerns, where the pair's width is right within 0.01 pt.
- **Ligatures**: pairs the `.tfm` joins (`fi`, `--`, two quotes), where the typed pair is as wide as the joined character.
- **Unkerned pairs**: letter pairs TeX leaves alone, which the font must leave alone too.

Fonts from OpenType files in the image:

| Family                                         | `.tfm`                                            | Font                         | As it is: advances | kerns        | ligatures | unkerned pairs | With TeX's metrics: advances | kerns            | ligatures    | unkerned pairs   | WOFF2, KB |
| ---------------------------------------------- | ------------------------------------------------- | ---------------------------- | ------------------ | ------------ | --------- | -------------- | ---------------------------- | ---------------- | ------------ | ---------------- | --------- |
| Computer Modern                                | `cmr10`                                           | `lmroman10-regular.otf`      | 119 of 121         | 112 of 122   | 3 of 9    | 2460 of 2588   | **121 of 121**               | **122 of 122**   | **9 of 9**   | **2588 of 2588** | 43        |
| Latin Modern                                   | `ec-lmr10`                                        | `lmroman10-regular.otf`      | 246 of 246         | 2464 of 2464 | 3 of 12   | 2462 of 2462   | **246 of 246**               | **2464 of 2464** | **12 of 12** | **2462 of 2462** | 44        |
| Times (URW Nimbus Roman)                       | `ptmr8r`                                          | `texgyretermes-regular.otf`  | 225 of 226         | 13 of 642    | 2 of 15   | 2431 of 2588   | **226 of 226**               | **642 of 642**   | **15 of 15** | **2588 of 2588** | 51        |
| newtx text (TeX Gyre Termes X)                 | `ntx-Regular-tlf-ot1r` with `ntx-Regular-tlf-ot1` | `TeXGyreTermesX-Regular.otf` | 121 of 121         | 450 of 450   | 3 of 9    | 2441 of 2441   | **121 of 121**               | **450 of 450**   | **9 of 9**   | **2441 of 2441** | 79        |
| Helvetica (TeX Gyre Heros)                     | `rm-qhvr`                                         | `texgyreheros-regular.otf`   | 248 of 248         | 2410 of 2410 | 4 of 12   | 2429 of 2429   | **248 of 248**               | **2410 of 2410** | **12 of 12** | **2429 of 2429** | 43        |
| Courier (URW Nimbus Mono)                      | `pcrr8r`                                          | `texgyrecursor-regular.otf`  | 226 of 226         | 0 of 0       | 0 of 2    | 2701 of 2704   | **226 of 226**               | **0 of 0**       | **2 of 2**   | **2704 of 2704** | 44        |
| Inconsolata                                    | `t1-zi4r-4`                                       | `Inconsolatazi4-Regular.otf` | 244 of 244         | 0 of 0       | 0 of 9    | 2704 of 2704   | **244 of 244**               | **0 of 0**       | **9 of 9**   | **2704 of 2704** | 22        |
| Helvetica (URW Nimbus Sans), not in the corpus | `phvr8r`                                          | `texgyreheros-regular.otf`   | 219 of 226         | 69 of 718    | 2 of 15   | 2410 of 2564   | **226 of 226**               | **718 of 718**   | **15 of 15** | **2564 of 2564** | 41        |
| Palatino (URW Palladio), not in the corpus     | `pplr8r`                                          | `texgyrepagella-regular.otf` | 199 of 226         | 5 of 260     | 3 of 15   | 2432 of 2637   | **226 of 226**               | **260 of 260**   | **15 of 15** | **2637 of 2637** | 77        |

Fonts converted from Type 1 files. Here "as it is" is the font after conversion and repair (advances and code points from the Type 1 file), before kerns and ligatures:

| Family                    | `.tfm`                                                   | Font                               | As it is: advances | kerns     | ligatures | unkerned pairs | With TeX's metrics: advances | kerns            | ligatures    | unkerned pairs   | WOFF2, KB |
| ------------------------- | -------------------------------------------------------- | ---------------------------------- | ------------------ | --------- | --------- | -------------- | ---------------------------- | ---------------- | ------------ | ---------------- | --------- |
| Linux Libertine           | `LinLibertineT-tlf-t1--base` with `LinLibertineT-tlf-t1` | converted from `LinLibertineT.pfb` | 248 of 248         | 0 of 4236 | 0 of 12   | 2317 of 2317   | **248 of 248**               | **4236 of 4236** | **12 of 12** | **2317 of 2317** | 176       |
| Linux Biolinum            | `LinBiolinumT-tlf-t1--base` with `LinBiolinumT-tlf-t1`   | converted from `LinBiolinumT.pfb`  | 249 of 249         | 0 of 4243 | 0 of 14   | 2315 of 2315   | **249 of 249**               | **4237 of 4243** | **14 of 14** | **2315 of 2315** | 157       |
| Times (URW Nimbus Roman)  | `ptmr8r`                                                 | converted from `utmr8a.pfb`        | 226 of 226         | 0 of 642  | 0 of 15   | 2588 of 2588   | **226 of 226**               | **642 of 642**   | **15 of 15** | **2588 of 2588** | 20        |
| Computer Modern           | `cmr10`                                                  | converted from `cmr10.pfb`         | 122 of 122         | 0 of 122  | 0 of 9    | 2588 of 2588   | **122 of 122**               | **122 of 122**   | **9 of 9**   | **2588 of 2588** | 13        |
| CM-Super (text companion) | `tcrm1095`                                               | converted from `sfrm1095.pfb`      | 73 of 73           | 0 of 0    | 0 of 0    | 0 of 0         | **73 of 73**                 | **0 of 0**       | **0 of 0**   | **0 of 0**       | 51        |
| txfonts typewriter        | `txtt`                                                   | converted from `txtt.pfb`          | 134 of 134         | 0 of 0    | 0 of 2    | 2704 of 2704   | **134 of 134**               | **0 of 0**       | **2 of 2**   | **2704 of 2704** | 8         |

| Family                    | What came out                                                                                                                         |
| ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| Linux Libertine           | converted from `LinLibertineT.pfb` (2673 of 2674 glyphs, 2276 with a code point; glyph order checked on 254 of 254 characters; 1.4 s) |
| Linux Biolinum            | converted from `LinBiolinumT.pfb` (2400 of 2401 glyphs, 2106 with a code point; glyph order checked on 254 of 254 characters; 0.8 s)  |
| Times (URW Nimbus Roman)  | converted from `utmr8a.pfb` (315 of 316 glyphs, 314 with a code point; glyph order checked on 229 of 229 characters; 1 s)             |
| Computer Modern           | converted from `cmr10.pfb` (131 of 132 glyphs, 129 with a code point; glyph order checked on 128 of 128 characters; 0.9 s)            |
| CM-Super (text companion) | converted from `sfrm1095.pfb` (584 of 585 glyphs, 485 with a code point; glyph order checked on 127 of 127 characters; 1.1 s)         |
| txfonts typewriter        | converted from `txtt.pfb` (134 of 135 glyphs, 134 with a code point; glyph order checked on 134 of 134 characters; 0.8 s)             |

One glyph per font is missing from LuaTeX's glyph list (in `cmr10.pfb` it is `nbspace`); it keeps the advance pdf.js gave it.

What this shows:

- **All 30 files load** (15 fonts, each both ways), so Chromium accepts the WOFF2 the script writes and the tables it adds.
- **With TeX's metrics written in, 9 families from OpenType and 6 converted fonts have every advance within 0.01 pt** (the done test asks for 5 families).
- **Kerns are right on every pair but six.** The six are in Biolinum and all end in U+203C (‼): Chromium did not apply the pair there. Not looked into further.
- **As it is, only the same-font files have TeX's kerns** (Latin Modern, Heros, newtx text: all pairs). Twins do not: Latin Modern kerns 128 letter pairs Computer Modern does not, Termes agrees with Times on 13 of 642.
- **Fonts join letters TeX does not.** Termes joins `ff`, Times has no such ligature; Cursor joins `fi`, `fl` and `ff` in a typewriter face. And no font joins `--` or two quotes as TeX does. Writing the `.tfm`'s ligatures into the font fixes both, and lets the page keep `--` as two characters in the text while it draws a dash of the right width.
- **A legacy `kern` table does not work**: Chromium ignored it in these fonts (0 of 122 pairs). The kerns go into `GPOS`.
- A specimen line of all 30 fonts was looked at in Chromium at 22 px: every converted font draws the right glyphs, kerned, with ligatures. Small sizes and hinting were not compared.

## Which tool

**None to add.** The whole pipeline is `texlua`, `tftopl`, `vftovp`, `t1disasm` and `pdftex` from the image, pdf.js from the repository, and Node.

| Need                      | Answer                                                            | Cost                                                               |
| ------------------------- | ----------------------------------------------------------------- | ------------------------------------------------------------------ |
| WOFF2                     | Brotli over the tables, no table transform (the format allows it) | 22 to 90 KB a face from OpenType, 40% to 68% smaller than the file |
| TeX's metrics in the font | `hmtx`, one `GPOS` pair lookup, one `GSUB` ligature lookup        | not timed on its own                                               |
| Type 1 to OpenType        | pdfTeX with `<<file.pfb` (whole font), then pdf.js                | 0.5 to 1.4 s a font; Libertine's 2,673 glyphs give 176 KB          |

FontForge would also convert, but it is not in the image and could not be fetched here to size; it is not needed.

## Licences

Quoted from the files in the image. Emphasis and "..." are mine.

| Family                                                     | Files' own words                                                                                                                                                                                                                                                             | Where                                                         | Reading                                                        |
| ---------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------- | -------------------------------------------------------------- |
| Latin Modern                                               | "Copyright 2003, 2009 B. Jackowski and J. M. Nowacki (on behalf of TeX users groups). This work is released under the GUST Font License"                                                                                                                                     | name table of `lmroman10-regular.otf`                         | Share, renamed, with notices                                   |
| TeX Gyre (Termes, Heros, Cursor, Pagella)                  | "Copyright 2006, 2009 for TeX Gyre extensions by B. Jackowski and J.M. Nowacki (on behalf of TeX users groups). This work is released under the GUST Font License"                                                                                                           | name table of `texgyretermes-regular.otf`                     | Share, renamed, with notices                                   |
| newtx text (TeX Gyre Termes X)                             | the TeX Gyre notice, then "Copyright (c) 2015--2021 Michael Sharpe, released under the equivalent LPPL license."                                                                                                                                                             | name table of `TeXGyreTermesX-Regular.otf`                    | Share, renamed, with notices                                   |
| Inconsolata                                                | "Copyright (c) 2006-2012, Raph Levien ..., Copyright (c) 2011-2012, Cyreal (cyreal.org), Copyright (c) 2013--2016 Michael Sharpe ... Licensed under SIL font license."                                                                                                       | name table of `Inconsolatazi4-Regular.otf`                    | Share, renamed, with notices                                   |
| Linux Libertine and Biolinum                               | "Linux Libertine by Philipp H. Poll, Open Font under Terms of following Free Software Licenses: GPL (General Public License) with font-exception and OFL (Open Font License)."                                                                                               | `/Notice` of `LinLibertineT.pfb`                              | Share under the OFL, renamed, with notices                     |
| Computer Modern and AMS fonts                              | "Copyright (c) 1997, 2009 American Mathematical Society ..., with Reserved Font Name CMR10. This Font Software is licensed under the SIL Open Font License, Version 1.1."                                                                                                    | header of `cmr10.pfb`                                         | Not served: Latin Modern stands in for text; maths is KaTeX    |
| URW Times, Helvetica, Courier, Palatino, Dingbats          | "See the file COPYING (GNU General Public License) for license conditions. As a special exception, permission is granted to include this font program in a Postscript or PDF file that consists of a document that contains text to be displayed or printed using this font" | `/Notice` of `utmr8a.pfb`, `uzdr.pfb`                         | Not served: TeX Gyre stands in; Dingbats from the PDF's subset |
| CM-Super                                                   | "Copyright (c) 2001 Vladimir Volovich ... See the file COPYING (GNU General Public License) for license conditions." and "License: GPL-2+ or GPL_Font_exception"                                                                                                             | header of `sfrm1095.pfb`; `/usr/share/doc/cm-super/copyright` | Held back: PDF's subset                                        |
| txfonts typewriter; newtx and txfonts maths                | "Version 3.0, GPL"; "Derived from TX fonts and GNUFreeFont, GNU 3.0"                                                                                                                                                                                                         | `/Notice` of `txtt.pfb`, `NewTXMI.pfb`                        | Held back: PDF's subset; maths is KaTeX                        |
| St Mary Road (maths)                                       | "Copyright (c) Taco Hoekwater, 1998. All rights reserved."                                                                                                                                                                                                                   | `/Notice` of `stmary10.pfb`                                   | Not served: maths is KaTeX. The file names no licence          |
| Fonts inside figures (Arial, Calibri, Times New Roman ...) | not ours to read                                                                                                                                                                                                                                                             | the papers' own PDFs                                          | Not served: they are pictures                                  |

The GUST Font License, in full in the image (`/usr/share/texmf/doc/fonts/tex-gyre/GUST-FONT-LICENSE.txt`):

> This work may be distributed and/or modified under the conditions of the LaTeX Project Public License, either version 1.3c of this license or (at your option) any later version.
>
> Please also observe the following clause: 1) it is requested, but not legally required, that derived works be distributed only after changing the names of the fonts comprising this work and given in an accompanying "manifest" ...

What the LPPL 1.3c asks of a changed copy (`/usr/share/doc/texlive-base/copyright`, clause 6):

> b. Every component of the Derived Work contains prominent notices detailing the nature of the changes to that component, or a prominent reference to another file that is distributed as part of the Derived Work and that contains a complete and accurate log of the changes.
>
> d. You distribute at least one of the following with the Derived Work: 1. A complete, unmodified copy of the Work ... 2. Information that is sufficient to obtain a complete, unmodified copy of the Work.

What follows for the service:

- A WOFF2 with TeX's metrics written in is a changed copy. It gets a new font name, a notice of the changes in its name table and a pointer to the original. That meets the GUST request and LPPL 6b and 6d.
- The OFL's text is not in the image, so it is not quoted. Its known conditions are the same in kind: keep the copyright and licence with the font, and do not use a Reserved Font Name on a changed copy. Libertine and Inconsolata declare none in these files; the service renames anyway.
- Do not use the `nimbus15` OpenType files (`ztm-Reg.otf`, `zco-Regular.otf`) as twins: their notice reads "Copyright 2015 by Michael Sharpe, AGPL".
- The URW and CM-Super exception names "a Postscript or PDF file". A web page is neither, which is why point 3 holds them back.

## Image size

Nothing must be added: **0 bytes**. For scale, the image is 4.25 GB, of which fonts are about 220 MB of OpenType under `texmf-dist`, 16 MB of Latin Modern and TeX Gyre OpenType, and 566 MB of Type 1.

The font service task lists `infra/tex/Dockerfile` among its files. This spike gives it no reason to change that file.

## What the font service (P08) should take from this

- **The table from TeX font to file**: same PostScript name first (it finds Latin Modern, TeX Gyre, newtx, Inconsolata), then the twin rules in the script's `FAMILIES` (`cmr10` to `lmroman10-regular.otf`, `utmr8a` to `texgyretermes-regular.otf` and so on), then conversion.
- **Match by name, not by widths.** Upright and oblique share advances, and every typewriter face matches every other.
- **Fonts preloaded in the format** (`cmr7`, `cmmi5`) are in no recorder file; take them from the log's font list and the map.
- **Kerns can live in the virtual font.** LaTeX sets Libertine and newtx through a `.vf`; the base `.tfm` pdfTeX maps has no kerns. The script carries a virtual font's pairs to the base font where a character maps to exactly one base character; characters built from several pieces were left out.
- **Ligature steps chain** (`f f` to `ff`, `ff i` to `ffi`); a font wants the whole typed sequence, so each step is unfolded.
- **pdf.js's converted font needs repair**: its advances for glyphs outside the PDF's encoding are not the font's, its glyph names sit one glyph late, and its copyright string is "See original notice". The script takes advances and glyph order from the Type 1 file, checks the order on every character of the encoding (254 of 254 for Libertine) and refuses the font on any miss. The real notice has to be written back.
- **One `GPOS` lookup holds about 15,000 pairs** (64 KB of 4-byte records) before it needs extension lookups; the largest here has 4,245. The script stops with an error past that.

## Limits of this spike

- Chromium only. Firefox and WebKit are not installed here; the WOFF2 and the tables are plain, but it was not run.
- One regular face per family in the browser; the file-level check covers every face.
- No map entry in the corpus slants or extends a font (`SlantFont`, `ExtendFont`); not tried.
- Size on screen, hinting and the look of converted glyphs at small sizes were not compared with the PDF.
- The licence table is a reading of notices, not legal advice.

## Every font file

"OpenType" and "the Type 1 file itself" count the characters of the file's `.tfm`s within 0.01 pt at 10 pt, with the largest difference in points.

| Font file              | PostScript name           | Papers | Web font from                                                      | Advances within 0.01 pt of the `.tfm`: OpenType | the Type 1 file itself  |
| ---------------------- | ------------------------- | ------ | ------------------------------------------------------------------ | ----------------------------------------------- | ----------------------- |
| `cmbx10.pfb`           | CMBX10                    | 6      | OpenType in the image, twin family: `lmroman10-bold.otf`           | 126 of 128 (max 0.3178)                         | 128 of 128 (max 0.0094) |
| `cmbx12.pfb`           | CMBX12                    | 4      | OpenType in the image, twin family: `lmroman12-bold.otf`           | 126 of 128 (max 0.3002)                         | 128 of 128 (max 0.0098) |
| `cmbx6.pfb`            | CMBX6                     | 1      | OpenType in the image, twin family: `lmroman6-bold.otf`            | 126 of 128 (max 0.3718)                         | 128 of 128 (max 0.0087) |
| `cmbx7.pfb`            | CMBX7                     | 1      | OpenType in the image, twin family: `lmroman7-bold.otf`            | 126 of 128 (max 0.3485)                         | 128 of 128 (max 0.0093) |
| `cmbx8.pfb`            | CMBX8                     | 3      | OpenType in the image, twin family: `lmroman8-bold.otf`            | 126 of 128 (max 0.3411)                         | 128 of 128 (max 0.0092) |
| `cmbx9.pfb`            | CMBX9                     | 4      | OpenType in the image, twin family: `lmroman9-bold.otf`            | 126 of 128 (max 0.3259)                         | 128 of 128 (max 0.0097) |
| `cmcsc10.pfb`          | CMCSC10                   | 3      | OpenType in the image, twin family: `lmromancaps10-regular.otf`    | 126 of 128 (max 0.2977)                         | 128 of 128 (max 0.0088) |
| `cmex10.pfb`           | CMEX10                    | 4      | not needed (maths: KaTeX draws it); convertible                    | n/a                                             | 128 of 128 (max 0.0089) |
| `cmmi10.pfb`           | CMMI10                    | 8      | not needed (maths: KaTeX draws it); convertible                    | n/a                                             | 128 of 128 (max 0.0098) |
| `cmmi12.pfb`           | CMMI12                    | 1      | not needed (maths: KaTeX draws it); convertible                    | n/a                                             | 128 of 128 (max 0.0099) |
| `cmmi5.pfb`            | CMMI5                     | 5      | not needed (maths: KaTeX draws it); convertible                    | n/a                                             | 128 of 128 (max 0.0096) |
| `cmmi6.pfb`            | CMMI6                     | 5      | not needed (maths: KaTeX draws it); convertible                    | n/a                                             | 128 of 128 (max 0.0098) |
| `cmmi7.pfb`            | CMMI7                     | 5      | not needed (maths: KaTeX draws it); convertible                    | n/a                                             | 128 of 128 (max 0.0097) |
| `cmmi8.pfb`            | CMMI8                     | 4      | not needed (maths: KaTeX draws it); convertible                    | n/a                                             | 128 of 128 (max 0.0097) |
| `cmmi9.pfb`            | CMMI9                     | 4      | not needed (maths: KaTeX draws it); convertible                    | n/a                                             | 128 of 128 (max 0.0098) |
| `cmmib10.pfb`          | CMMIB10                   | 3      | not needed (maths: KaTeX draws it); convertible                    | n/a                                             | 128 of 128 (max 0.0096) |
| `cmr10.pfb`            | CMR10                     | 9      | OpenType in the image, twin family: `lmroman10-regular.otf`        | 126 of 128 (max 0.28)                           | 128 of 128 (max 0.0089) |
| `cmr12.pfb`            | CMR12                     | 2      | OpenType in the image, twin family: `lmroman12-regular.otf`        | 126 of 128 (max 0.2758)                         | 128 of 128 (max 0.0099) |
| `cmr17.pfb`            | CMR17                     | 2      | OpenType in the image, twin family: `lmroman17-regular.otf`        | 126 of 128 (max 0.2562)                         | 128 of 128 (max 0.0097) |
| `cmr5.pfb`             | CMR5                      | 3      | OpenType in the image, twin family: `lmroman5-regular.otf`         | 126 of 128 (max 0.3457)                         | 128 of 128 (max 0.0091) |
| `cmr6.pfb`             | CMR6                      | 5      | OpenType in the image, twin family: `lmroman6-regular.otf`         | 126 of 128 (max 0.321)                          | 128 of 128 (max 0.0096) |
| `cmr7.pfb`             | CMR7                      | 6      | OpenType in the image, twin family: `lmroman7-regular.otf`         | 126 of 128 (max 0.3145)                         | 128 of 128 (max 0.0097) |
| `cmr8.pfb`             | CMR8                      | 6      | OpenType in the image, twin family: `lmroman8-regular.otf`         | 126 of 128 (max 0.2926)                         | 128 of 128 (max 0.0093) |
| `cmr9.pfb`             | CMR9                      | 5      | OpenType in the image, twin family: `lmroman9-regular.otf`         | 126 of 128 (max 0.2789)                         | 128 of 128 (max 0.0099) |
| `cmss10.pfb`           | CMSS10                    | 1      | OpenType in the image, twin family: `lmsans10-regular.otf`         | 126 of 128 (max 0.28)                           | 128 of 128 (max 0.0089) |
| `cmss9.pfb`            | CMSS9                     | 1      | OpenType in the image, twin family: `lmsans9-regular.otf`          | 126 of 128 (max 0.2789)                         | 128 of 128 (max 0.0098) |
| `cmssbx10.pfb`         | CMSSBX10                  | 1      | OpenType in the image, twin family: `lmsans10-bold.otf`            | 126 of 128 (max 0.2934)                         | 128 of 128 (max 0.0089) |
| `cmssi10.pfb`          | CMSSI10                   | 1      | OpenType in the image, twin family: `lmsans10-oblique.otf`         | 126 of 128 (max 0.28)                           | 128 of 128 (max 0.0089) |
| `cmsy10.pfb`           | CMSY10                    | 7      | not needed (maths: KaTeX draws it); convertible                    | n/a                                             | 128 of 128 (max 0.0095) |
| `cmsy5.pfb`            | CMSY5                     | 5      | not needed (maths: KaTeX draws it); convertible                    | n/a                                             | 128 of 128 (max 0.0098) |
| `cmsy6.pfb`            | CMSY6                     | 3      | not needed (maths: KaTeX draws it); convertible                    | n/a                                             | 128 of 128 (max 0.0096) |
| `cmsy7.pfb`            | CMSY7                     | 6      | not needed (maths: KaTeX draws it); convertible                    | n/a                                             | 128 of 128 (max 0.0093) |
| `cmsy8.pfb`            | CMSY8                     | 3      | not needed (maths: KaTeX draws it); convertible                    | n/a                                             | 128 of 128 (max 0.0098) |
| `cmsy9.pfb`            | CMSY9                     | 4      | not needed (maths: KaTeX draws it); convertible                    | n/a                                             | 128 of 128 (max 0.0098) |
| `cmti10.pfb`           | CMTI10                    | 5      | OpenType in the image, twin family: `lmroman10-italic.otf`         | 125 of 128 (max 0.2522)                         | 128 of 128 (max 0.0089) |
| `cmti12.pfb`           | CMTI12                    | 1      | OpenType in the image, twin family: `lmroman12-italic.otf`         | 125 of 128 (max 0.2501)                         | 128 of 128 (max 0.0086) |
| `cmti7.pfb`            | CMTI7                     | 1      | OpenType in the image, twin family: `lmroman7-italic.otf`          | 125 of 128 (max 0.2962)                         | 128 of 128 (max 0.0099) |
| `cmti8.pfb`            | CMTI8                     | 1      | OpenType in the image, twin family: `lmroman8-italic.otf`          | 125 of 128 (max 0.29)                           | 128 of 128 (max 0.0097) |
| `cmti9.pfb`            | CMTI9                     | 1      | OpenType in the image, twin family: `lmroman9-italic.otf`          | 125 of 128 (max 0.2678)                         | 128 of 128 (max 0.0097) |
| `cmtt10.pfb`           | CMTT10                    | 1      | OpenType in the image, twin family: `lmmono10-regular.otf`         | 127 of 128 (max 0)                              | 128 of 128 (max 0)      |
| `cmtt8.pfb`            | CMTT8                     | 2      | OpenType in the image, twin family: `lmmono8-regular.otf`          | 127 of 128 (max 0.0026)                         | 128 of 128 (max 0.0026) |
| `cmtt9.pfb`            | CMTT9                     | 1      | OpenType in the image, twin family: `lmmono9-regular.otf`          | 127 of 128 (max 0.0001)                         | 128 of 128 (max 0.0001) |
| `cmbsy9.pfb`           | CMBSY9                    | 1      | not needed (maths: KaTeX draws it); convertible                    | n/a                                             | 128 of 128 (max 0.0092) |
| `cmex7.pfb`            | CMEX7                     | 2      | not needed (maths: KaTeX draws it); convertible                    | n/a                                             | 128 of 128 (max 0.0096) |
| `cmex9.pfb`            | CMEX9                     | 2      | not needed (maths: KaTeX draws it); convertible                    | n/a                                             | 128 of 128 (max 0.0098) |
| `cmmib7.pfb`           | CMMIB7                    | 2      | not needed (maths: KaTeX draws it); convertible                    | n/a                                             | 128 of 128 (max 0.0096) |
| `cmmib9.pfb`           | CMMIB9                    | 2      | not needed (maths: KaTeX draws it); convertible                    | n/a                                             | 128 of 128 (max 0.0097) |
| `eufm10.pfb`           | EUFM10                    | 1      | not needed (maths: KaTeX draws it); convertible                    | n/a                                             | 92 of 92 (max 0.0049)   |
| `msam10.pfb`           | MSAM10                    | 2      | not needed (maths: KaTeX draws it); convertible                    | n/a                                             | 128 of 128 (max 0.0089) |
| `msbm10.pfb`           | MSBM10                    | 4      | not needed (maths: KaTeX draws it); convertible                    | n/a                                             | 123 of 123 (max 0.009)  |
| `msbm7.pfb`            | MSBM7                     | 1      | not needed (maths: KaTeX draws it); convertible                    | n/a                                             | 123 of 123 (max 0.0095) |
| `Inconsolata-zi4b.pfb` | Inconsolatazi4-Bold       | 1      | OpenType in the image: `Inconsolatazi4-Bold.otf`                   | 244 of 244 (max 0)                              | 243 of 244 (max 0)      |
| `Inconsolata-zi4r.pfb` | Inconsolatazi4-Regular    | 1      | OpenType in the image: `Inconsolatazi4-Regular.otf`                | 245 of 245 (max 0)                              | 244 of 245 (max 0)      |
| `LinBiolinumT.pfb`     | LinBiolinumT              | 1      | converted from the Type 1 file                                     | n/a                                             | 254 of 254 (max 0)      |
| `LinBiolinumTB.pfb`    | LinBiolinumTB             | 2      | converted from the Type 1 file                                     | n/a                                             | 254 of 254 (max 0)      |
| `LinLibertineT.pfb`    | LinLibertineT             | 2      | converted from the Type 1 file                                     | n/a                                             | 735 of 735 (max 0)      |
| `LinLibertineTB.pfb`   | LinLibertineTB            | 2      | converted from the Type 1 file                                     | n/a                                             | 580 of 580 (max 0)      |
| `LinLibertineTI.pfb`   | LinLibertineTI            | 2      | converted from the Type 1 file                                     | n/a                                             | 505 of 505 (max 0)      |
| `LinLibertineTZ.pfb`   | LinLibertineTZ            | 1      | converted from the Type 1 file                                     | n/a                                             | 141 of 141 (max 0)      |
| `LibertineMathMI.pfb`  | LibertineMathMI           | 1      | not needed (maths: KaTeX draws it); convertible                    | n/a                                             | 149 of 150 (max 0)      |
| `LibertineMathMI5.pfb` | LibertineMathMI5          | 1      | not needed (maths: KaTeX draws it); convertible                    | n/a                                             | 148 of 149 (max 0)      |
| `LibertineMathMI7.pfb` | LibertineMathMI7          | 1      | not needed (maths: KaTeX draws it); convertible                    | n/a                                             | 148 of 149 (max 0)      |
| `LibertineMathRM.pfb`  | LibertineMathRM           | 1      | not needed (maths: KaTeX draws it); convertible                    | n/a                                             | 70 of 71 (max 0)        |
| `NewTXMI.pfb`          | NewTXMI                   | 2      | not needed (maths: KaTeX draws it); convertible                    | n/a                                             | 169 of 170 (max 0)      |
| `NewTXMI5.pfb`         | NewTXMI5                  | 3      | not needed (maths: KaTeX draws it); convertible                    | n/a                                             | 169 of 170 (max 0)      |
| `NewTXMI7.pfb`         | NewTXMI7                  | 3      | not needed (maths: KaTeX draws it); convertible                    | n/a                                             | 169 of 170 (max 0)      |
| `txexs.pfb`            | txexs                     | 2      | not needed (maths: KaTeX draws it); convertible                    | n/a                                             | 203 of 204 (max 0)      |
| `txmiaX.pfb`           | txmiaX                    | 3      | not needed (maths: KaTeX draws it); convertible                    | n/a                                             | 208 of 209 (max 0)      |
| `txsys.pfb`            | txsys                     | 4      | not needed (maths: KaTeX draws it); convertible                    | n/a                                             | 204 of 205 (max 0)      |
| `ztmb.pfb`             | TeXGyreTermesX-Bold       | 2      | OpenType in the image: `TeXGyreTermesX-Bold.otf`                   | 128 of 128 (max 0)                              | 128 of 128 (max 0)      |
| `ztmbi.pfb`            | TeXGyreTermesX-BoldItalic | 1      | OpenType in the image: `TeXGyreTermesX-BoldItalic.otf`             | 128 of 128 (max 0)                              | 128 of 128 (max 0)      |
| `ztmr.pfb`             | TeXGyreTermesX-Regular    | 2      | OpenType in the image: `TeXGyreTermesX-Regular.otf`                | 251 of 251 (max 0)                              | 251 of 251 (max 0)      |
| `ztmri.pfb`            | TeXGyreTermesX-Italic     | 1      | OpenType in the image: `TeXGyreTermesX-Italic.otf`                 | 128 of 128 (max 0)                              | 128 of 128 (max 0)      |
| `stmary10.pfb`         | stmary10                  | 1      | not needed (maths: KaTeX draws it); convertible                    | n/a                                             | 127 of 128 (max 0.0045) |
| `stmary8.pfb`          | stmary8                   | 1      | not needed (maths: KaTeX draws it); convertible                    | n/a                                             | 127 of 128 (max 0.0048) |
| `txsya.pfb`            | txsya                     | 1      | not needed (maths: KaTeX draws it); convertible                    | n/a                                             | 128 of 128 (max 0)      |
| `txsyb.pfb`            | txsyb                     | 2      | not needed (maths: KaTeX draws it); convertible                    | n/a                                             | 123 of 123 (max 0)      |
| `txtt.pfb`             | txtt                      | 1      | convertible; held back for its licence                             | n/a                                             | 134 of 134 (max 0)      |
| `ucrb8a.pfb`           | NimbusMonL-Bold           | 1      | OpenType in the image, twin family: `texgyrecursor-bold.otf`       | 229 of 229 (max 0)                              | 229 of 229 (max 0)      |
| `ucrr8a.pfb`           | NimbusMonL-Regu           | 3      | OpenType in the image, twin family: `texgyrecursor-regular.otf`    | 229 of 229 (max 0)                              | 229 of 229 (max 0)      |
| `ucrro8a.pfb`          | NimbusMonL-ReguObli       | 1      | OpenType in the image, twin family: `texgyrecursor-italic.otf`     | 228 of 229 (max 0.52)                           | 229 of 229 (max 0)      |
| `utmb8a.pfb`           | NimbusRomNo9L-Medi        | 4      | OpenType in the image, twin family: `texgyretermes-bold.otf`       | 228 of 229 (max 1.2401)                         | 229 of 229 (max 0.0001) |
| `utmbi8a.pfb`          | NimbusRomNo9L-MediItal    | 3      | OpenType in the image, twin family: `texgyretermes-bolditalic.otf` | 225 of 229 (max 1.0701)                         | 229 of 229 (max 0.0001) |
| `utmr8a.pfb`           | NimbusRomNo9L-Regu        | 4      | OpenType in the image, twin family: `texgyretermes-regular.otf`    | 228 of 229 (max 0.9)                            | 229 of 229 (max 0.0001) |
| `utmri8a.pfb`          | NimbusRomNo9L-ReguItal    | 4      | OpenType in the image, twin family: `texgyretermes-italic.otf`     | 226 of 229 (max 0.92)                           | 229 of 229 (max 0.0001) |
| `uzdr.pfb`             | Dingbats                  | 1      | convertible; held back for its licence                             | n/a                                             | 186 of 186 (max 0)      |
| `sfrm0900.pfb`         | SFRM0900                  | 1      | convertible; held back for its licence                             | n/a                                             | 127 of 128 (max 0.0097) |
| `sfrm1095.pfb`         | SFRM1095                  | 1      | convertible; held back for its licence                             | n/a                                             | 127 of 128 (max 0.0098) |
| `lmbx10.pfb`           | LMRoman10-Bold            | 2      | OpenType in the image: `lmroman10-bold.otf`                        | 255 of 256 (max 0.005)                          | 256 of 256 (max 0.0095) |
| `lmbx12.pfb`           | LMRoman12-Bold            | 3      | OpenType in the image: `lmroman12-bold.otf`                        | 255 of 256 (max 0.005)                          | 256 of 256 (max 0.0092) |
| `lmex10.pfb`           | LMMathExtension10-Regular | 1      | not needed (maths: KaTeX draws it); convertible                    | n/a                                             | 127 of 128 (max 0.0089) |
| `lmmi10.pfb`           | LMMathItalic10-Regular    | 3      | not needed (maths: KaTeX draws it); convertible                    | n/a                                             | 127 of 128 (max 0.0098) |
| `lmmi7.pfb`            | LMMathItalic7-Regular     | 1      | not needed (maths: KaTeX draws it); convertible                    | n/a                                             | 127 of 128 (max 0.0097) |
| `lmmi8.pfb`            | LMMathItalic8-Regular     | 1      | not needed (maths: KaTeX draws it); convertible                    | n/a                                             | 127 of 128 (max 0.0097) |
| `lmr10.pfb`            | LMRoman10-Regular         | 3      | OpenType in the image: `lmroman10-regular.otf`                     | 636 of 643 (max 0.0045)                         | 643 of 643 (max 0.009)  |
| `lmr12.pfb`            | LMRoman12-Regular         | 3      | OpenType in the image: `lmroman12-regular.otf`                     | 510 of 512 (max 0.005)                          | 512 of 512 (max 0.0092) |
| `lmr17.pfb`            | LMRoman17-Regular         | 3      | OpenType in the image: `lmroman17-regular.otf`                     | 255 of 256 (max 0.0051)                         | 256 of 256 (max 0.0098) |
| `lmr6.pfb`             | LMRoman6-Regular          | 1      | OpenType in the image: `lmroman6-regular.otf`                      | 510 of 512 (max 0.005)                          | 512 of 512 (max 0.0096) |
| `lmr8.pfb`             | LMRoman8-Regular          | 1      | OpenType in the image: `lmroman8-regular.otf`                      | 510 of 512 (max 0.005)                          | 512 of 512 (max 0.0094) |
| `lmr9.pfb`             | LMRoman9-Regular          | 1      | OpenType in the image: `lmroman9-regular.otf`                      | 510 of 512 (max 0.005)                          | 512 of 512 (max 0.0094) |
| `lmri10.pfb`           | LMRoman10-Italic          | 3      | OpenType in the image: `lmroman10-italic.otf`                      | 255 of 256 (max 0.005)                          | 256 of 256 (max 0.009)  |
| `lmsy10.pfb`           | LMMathSymbols10-Regular   | 2      | not needed (maths: KaTeX draws it); convertible                    | n/a                                             | 129 of 130 (max 0.0095) |
| `lmtk10.pfb`           | LMMonoLt10-Bold           | 1      | OpenType in the image: `lmmonolt10-bold.otf`                       | 248 of 248 (max 0)                              | 248 of 248 (max 0)      |
| `lmtt10.pfb`           | LMMono10-Regular          | 1      | OpenType in the image: `lmmono10-regular.otf`                      | 248 of 248 (max 0)                              | 248 of 248 (max 0)      |
| `lmtt9.pfb`            | LMMono9-Regular           | 1      | OpenType in the image: `lmmono9-regular.otf`                       | 248 of 248 (max 0)                              | 248 of 248 (max 0)      |
| `lmtti10.pfb`          | LMMono10-Italic           | 1      | OpenType in the image: `lmmono10-italic.otf`                       | 248 of 248 (max 0)                              | 248 of 248 (max 0)      |
| `qhvr.pfb`             | TeXGyreHeros-Regular      | 1      | OpenType in the image: `texgyreheros-regular.otf`                  | 255 of 256 (max 0)                              | 256 of 256 (max 0)      |
| `uhvr8a.pfb`           | NimbusSanL-Regu           | none   | OpenType in the image, twin family: `texgyreheros-regular.otf`     | 222 of 229 (max 1.3601)                         | 222 of 229 (max 2.06)   |
| `uplr8a.pfb`           | URWPalladioL-Roma         | none   | OpenType in the image, twin family: `texgyrepagella-regular.otf`   | 202 of 229 (max 3.9799)                         | 229 of 229 (max 0.0001) |

Fonts in the PDFs that TeX did not set from a Type 1 file:

| Paper              | Font in the PDF that TeX did not set from a Type 1 file | Where it is from                            |
| ------------------ | ------------------------------------------------------- | ------------------------------------------- |
| real-xelatex       | LMRoman10-Bold (CIDFontType0)                           | set by XeLaTeX from `lmroman10-bold.otf`    |
| real-xelatex       | LMRoman10-Regular (CIDFontType0)                        | set by XeLaTeX from `lmroman10-regular.otf` |
| real-xelatex       | LMRoman12-Bold (CIDFontType0)                           | set by XeLaTeX from `lmroman12-bold.otf`    |
| real-xelatex       | LMRoman12-Regular (CIDFontType0)                        | set by XeLaTeX from `lmroman12-regular.otf` |
| real-xelatex       | LMRoman17-Regular (CIDFontType0)                        | set by XeLaTeX from `lmroman17-regular.otf` |
| real-xelatex       | LatinModernMath-Regular (CIDFontType0)                  | set by XeLaTeX from `latinmodern-math.otf`  |
| amortized-evidence | TimesNewRomanPS-BoldMT (CIDFontType2)                   | inside an included figure                   |
| amortized-evidence | TimesNewRomanPSMT (CIDFontType2)                        | inside an included figure                   |
| amortized-evidence | TimesNewRomanPSMT (TrueType)                            | inside an included figure                   |
| copied-perturbed   | DejaVuSans (Type3)                                      | inside an included figure                   |
| copied-perturbed   | DejaVuSans-Oblique (Type3)                              | inside an included figure                   |
| lind-jepa          | ArialMT (TrueType)                                      | inside an included figure                   |
| lind-jepa          | Calibri (TrueType)                                      | inside an included figure                   |
| lind-jepa          | Calibri-Bold (TrueType)                                 | inside an included figure                   |
| lind-jepa          | Calibri-Light (TrueType)                                | inside an included figure                   |
| lind-jepa          | CambriaMath (CIDFontType2)                              | inside an included figure                   |
| lind-jepa          | Cmmi10 (CIDFontType2)                                   | inside an included figure                   |
| lind-jepa          | Cmr10 (CIDFontType2)                                    | inside an included figure                   |
| lind-jepa          | Cmsy10 (CIDFontType2)                                   | inside an included figure                   |
| lind-jepa          | DejaVuSans (CIDFontType2)                               | inside an included figure                   |
| lind-jepa          | DejaVuSans-Oblique (CIDFontType2)                       | inside an included figure                   |
| lind-jepa          | DejaVuSerif (CIDFontType2)                              | inside an included figure                   |
| lind-jepa          | LiberationSans (CIDFontType2)                           | inside an included figure                   |
| lind-jepa          | LiberationSans-Bold (CIDFontType2)                      | inside an included figure                   |
| lind-jepa          | TimesNewRomanPS-BoldMT (CIDFontType2)                   | inside an included figure                   |
| lind-jepa          | TimesNewRomanPSMT (CIDFontType2)                        | inside an included figure                   |
| dawn-thermal       | STIXGeneral-Bold (Type3)                                | inside an included figure                   |
| dawn-thermal       | STIXGeneral-Italic (Type3)                              | inside an included figure                   |
| dawn-thermal       | STIXGeneral-Regular (Type3)                             | inside an included figure                   |
| dawn-thermal       | STIXNonUnicode-Italic (Type3)                           | inside an included figure                   |
