"""Draws App Maker's own icon: a second app lifted from the first. Usage: python scripts/make_icon.py"""
from PIL import Image, ImageDraw
S = 1024
im = Image.new("RGBA", (S, S)); d = ImageDraw.Draw(im)
d.rounded_rectangle((32, 32, S - 32, S - 32), 210, fill="#0A7A4B")
d.rounded_rectangle((210, 380, 640, 810), 96, fill="#5FB58D")
d.rounded_rectangle((384, 214, 814, 644), 96, fill="#FFFFFF")
d.rounded_rectangle((571, 319, 627, 539), 28, fill="#0A7A4B")
d.rounded_rectangle((489, 401, 709, 457), 28, fill="#0A7A4B")
im.resize((512, 512), Image.LANCZOS).save("src/ui/icon.png")
im.save("build/icon.ico", sizes=[(s, s) for s in (16, 24, 32, 48, 64, 128, 256)])
