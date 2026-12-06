Source Han Serif CN (Heavy), subset to the glyphs used by the TA Gallery UI.

Original: https://github.com/adobe-fonts/source-han-serif
Upstream file: SubsetOTF/CN/SourceHanSerifCN-Heavy.otf
Copyright 2017-2022 Adobe (http://www.adobe.com/), with Reserved Font Name 'Source'.
Licensed under the SIL Open Font License 1.1 — see OFL.txt in this folder.

The subset was produced with fonttools (4.58):

  pyftsubset "SourceHanSerifCN-Heavy.otf" \
    --text-file=glyphs.txt \
    --flavor=woff2 \
    --output-file=ta-serif-heavy.woff2 \
    --layout-features=kern,liga --no-hinting

glyphs.txt is the union of every string in web/src plus the catalog titles,
summaries, and category copy (~1,100 code points). CJK punctuation is included
on purpose — the Windows store build of this font drops it, which makes
headings mix two serif faces.

If you add large amounts of new display copy, regenerate the subset or the new
glyphs will fall back to the next serif in the stack.
