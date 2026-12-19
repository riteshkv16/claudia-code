#!/usr/bin/env python3
"""Assembles the source parts into the single deliverable: ../claudia-code.html"""
import os
here = os.path.dirname(os.path.abspath(__file__))
rd = lambda n: open(os.path.join(here, n), encoding='utf-8').read()
js = '\n'.join(rd(n) for n in ('app1.js', 'app2.js', 'app3.js', 'app4.js'))
assert '</script' not in js.lower(), 'a literal closing script tag in the JS would break the page'
html = ('<!DOCTYPE html>\n<html lang="en" data-theme="light">\n<head>\n<meta charset="utf-8">\n'
        '<meta name="viewport" content="width=device-width, initial-scale=1">\n<title>Claudia Code</title>\n'
        '<style>\n' + rd('styles.css') + '</style>\n</head>\n<body>\n' + rd('body.html') +
        '<script>\n' + js + '</script>\n</body>\n</html>\n')
out = os.path.join(here, '..', 'claudia-code.html')
open(out, 'w', encoding='utf-8').write(html)
print('wrote claudia-code.html: %d lines, %d bytes' % (html.count('\n'), len(html.encode())))
