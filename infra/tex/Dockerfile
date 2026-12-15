# TeX Live toolchain for compile jobs, and rsvg-convert with one font family for drawing charts.
# The base image is pinned by digest and the packages come from that Debian release, so the same
# Dockerfile gives the same toolchain.
FROM debian:bookworm-slim@sha256:734a72b3d6142a71993b4bc580ca01d8ca687f77a2c422d96a961d3376b179bc

# tex-gyre (tgtermes, tgpagella, tgheros ...) is only recommended by texlive-fonts-recommended, and its
# OpenType files (TeX Gyre Termes by name, TeX Gyre Pagella Math) are in fonts-texgyre and
# fonts-texgyre-math, which tex-gyre only recommends; they go under /usr/share/fonts, which fontconfig
# reads already. texlive-humanities: qtree, dramatist, gb4e, linguex.
RUN apt-get update \
 && apt-get install -y --no-install-recommends \
      latexmk biber \
      texlive-latex-base texlive-latex-recommended texlive-latex-extra \
      texlive-xetex texlive-luatex \
      texlive-publishers texlive-science texlive-fonts-recommended texlive-fonts-extra \
      texlive-bibtex-extra \
      cm-super texlive-plain-generic \
      tex-gyre fonts-texgyre fonts-texgyre-math texlive-humanities \
      texlive-lang-german texlive-lang-french texlive-lang-spanish texlive-lang-italian \
      texlive-lang-portuguese texlive-lang-european texlive-lang-polish texlive-lang-cyrillic \
      librsvg2-bin fonts-dejavu-core \
 && rm -rf /var/lib/apt/lists/*

# XeLaTeX finds fonts by name through fontconfig, which does not know the TeX Live font folders.
# Register them and build the cache now, as the root is read-only when jobs run.
RUN printf '<?xml version="1.0"?>\n<fontconfig>\n  <dir>/usr/share/texlive/texmf-dist/fonts/opentype</dir>\n  <dir>/usr/share/texlive/texmf-dist/fonts/truetype</dir>\n</fontconfig>\n' \
      > /etc/fonts/conf.d/09-texlive-fonts.conf \
 && fc-cache -f

# LuaLaTeX: luaotfload's font-name index and the OpenType caches of the standard fonts (Latin
# Modern, TeX Gyre and their maths), made now; otherwise every build makes them again in its fresh
# /tmp, 2.5 s and more. Built as root, they go to the first writable cache folder, /var/lib/texmf
# (TEXMFSYSVAR). A job reads the font caches from there: TEXMFCACHE lists it ahead of the job's own
# TEXMFVAR. The index it looks for only under the writable TEXMFVAR, so luaotfload.conf names it by
# a path that climbs from there (as deep as TEXMFVAR is, up to 12) back to /var/lib/texmf.
RUN mkdir -p /etc/texmf/tex/luatex \
 && printf '[paths]\n  index-file = %s/var/lib/texmf/luatex-cache/generic/names/luaotfload-names.lua\n' \
      ../../../../../../../../../../../.. > /etc/texmf/tex/luatex/luaotfload.conf \
 && luaotfload-tool --update \
 && cd /tmp \
 && { printf '%s\n' '\documentclass{article}' '\begin{document}'; \
      for f in /usr/share/texmf/fonts/opentype/public/lm*/*.otf \
               /usr/share/texmf/fonts/opentype/public/tex-gyre*/*.otf; do \
        printf '\\font\\x={file:%s}\\x x\n' "${f##*/}"; done; \
      printf '%s\n' '\end{document}'; } > fonts.tex \
 && lualatex -interaction=nonstopmode -halt-on-error fonts.tex >/dev/null \
 && rm -rf /tmp/* /root/.texlive2022 \
 && rm /var/lib/texmf/luatex-cache/generic/fonts/otl/*.lua

# Jobs run as an unprivileged user with a read-only root; only /work and /tmp are writable.
RUN useradd --uid 10001 --no-create-home tex
USER tex
WORKDIR /work
