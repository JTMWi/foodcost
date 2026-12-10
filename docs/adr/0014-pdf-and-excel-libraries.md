# 0014 Read PDFs and Excel files with maintained libraries

Date: 2026-12-10 · Status: accepted

## Context
Invoice import read PDFs and `.xlsx` files with parsers written by hand (about 600 lines): no dependency, but
every supplier's odd file would be ours to debug, and PDF is a large format. A code review on 10 Dec 2026 named
this as a maintenance risk. What matters, in order: actively maintained, installable from the npm registry (so
audits and update proposals see it), no native build in the Alpine image, safe on files from outside, easy to
replace. Not needed: writing files, drawing pages, old `.xls` files.

## Decision
- **PDF: `unpdf`**, a small wrapper around Mozilla's PDF.js with its own build of it and no dependencies.
  Considered: `pdfjs-dist` directly (the same engine, more set-up in Node and an optional native canvas package)
  and `pdf-parse` (text without positions, described as unmaintained).
- **Excel: `read-excel-file`** (reads `.xlsx` rows, nothing else). Considered: SheetJS (most complete, but the
  maintained releases are not on npm, so outside audits and update proposals) and `exceljs` (no release in over a
  year).
- Each library is imported by one file only: `packages/importer/src/pdf-read.ts` and `xlsx-read.ts`. They give
  the same shapes as before (`{ lines, images }` and rows of text), so the line reader, OCR and the AI reader did
  not change. A test fails if another file imports either library.
- A PDF is read on a thread of its own that `parsePdf` stops after 30 seconds or when the process has grown by
  512 MB. The hand-written parser had unpack limits per stream; a library does not, and this guard holds whatever
  the file does once unpacked. An `.xlsx` goes through our own zip reader first, which keeps its unpack limits.
- Versions are pinned and at least a week old when chosen (`unpdf` 2.2.3, `read-excel-file` 9.3.20).

## Consequences
- Scanned pages reach Tesseract as PNG pictures made from the page's pixels (before: the JPEG as stored in the PDF).
- The recorded results for the sample files changed in two places, both spacing inside a raw line; every line read
  from them (code, description, amount, price, total) is the same.
- A PDF locked with a password, and one stopped by the guard, now say so in plain words.
- The memory guard watches the whole process, so a large upload handled at the same moment can stop a harmless
  PDF. It then asks to try again or use another reader.
- `read-excel-file` fails on a workbook whose parts list has no types (not a valid `.xlsx`; the hand-written
  parser read those). The app says the workbook is not complete.

## Revisit when
- `unpdf` goes a year without a release: point it at `pdfjs-dist` (one line, `definePDFJSModule`) or use
  `pdfjs-dist` directly; only `pdf-read.ts` changes.
- Suppliers send `.xls` or `.ods` files often enough to matter: SheetJS reads both.
