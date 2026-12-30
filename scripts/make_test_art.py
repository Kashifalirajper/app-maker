"""Draws the old and new pictures, PDF used by the tests. Usage: python make_test_art.py <classic fixture dir> <new art dir>"""
import sys, os
from PIL import Image, ImageDraw, ImageFont
fixture, art = sys.argv[1:3]
res = os.path.join(fixture, "viewer/src/main/res"); os.makedirs(art, exist_ok=True)
font = lambda s: ImageFont.truetype("C:/Windows/Fonts/segoeuib.ttf", s)
def card(size, bg, text, fg="white", fs=60):
    im = Image.new("RGB", size, bg); d = ImageDraw.Draw(im)
    d.text((size[0]/2, size[1]/2), text, fill=fg, font=font(fs), anchor="mm", align="center"); return im
def logo(size, color, letter):
    im = Image.new("RGBA", (size, size)); d = ImageDraw.Draw(im); m = size//10
    d.ellipse((m, m, size-m, size-m), fill=color); d.text((size/2, size/2), letter, fill="white", font=font(size//2), anchor="mm"); return im
for folder, s in (("mipmap-mdpi", 48), ("mipmap-xxhdpi", 144)):
    for n in ("ic_launcher", "ic_launcher_round"): logo(s, "#8A1C1C", "O").save(f"{res}/{folder}/{n}.png")
logo(324, "#8A1C1C", "O").save(f"{res}/mipmap-xxhdpi/ic_launcher_foreground.png")
logo(240, "#C94F4F", "O").save(f"{res}/drawable-xhdpi/logo.png")
card((900, 600), "#8A1C1C", "OLD IMAGE").save(f"{res}/drawable/main_image.jpg")
card((595, 842), "white", "OLD PDF", "black").save(os.path.join(fixture, "viewer/src/main/assets/docs/document.pdf"))
logo(1024, "#E0A100", "B").save(f"{art}/icon.png")
card((1024, 1024), "#1D4E89", "Blue\nBay", fs=300).save(f"{art}/icon_solid.jpg")
card((1080, 1920), "#1D4E89", "Welcome to\nBlue Bay", fs=130).save(f"{art}/poster.webp")
logo(900, "#0E8C7F", "S").save(f"{art}/splash.png")
pages = [card((1190, 1684), "white", f"Menu page {i}", "#1D4E89", 120) for i in (1, 2, 3)]
pages[0].save(f"{art}/menu.pdf", save_all=True, append_images=pages[1:])
