# python media/make-gifs.py  -> media/idle.gif, thinking.gif, working.gif
# Mascot: a little terminal screen on legs. 32x32 pixel grid scaled x8.
from PIL import Image, ImageDraw
import os

S, Z = 32, 8
BG, BODY, EDGE, SCREEN = (11, 11, 14), (205, 214, 230), (120, 132, 156), (22, 30, 48)
GREEN, WHITE, YEL, ORANGE, GREY = (80, 230, 140), (240, 244, 250), (250, 204, 40), (240, 130, 40), (150, 160, 180)
OUT = os.path.dirname(os.path.abspath(__file__))


def base(dy=0, eyes='open', mouth=True):
    im = Image.new('RGB', (S, S), BG)
    d = ImageDraw.Draw(im)
    y = 12 + dy
    d.rectangle([8, y, 23, y + 12], fill=BODY)            # case
    d.rectangle([8, y + 12, 23, y + 12], fill=EDGE)        # bottom shade
    d.rectangle([10, y + 2, 21, y + 9], fill=SCREEN)       # screen
    d.rectangle([11, y + 13, 12, y + 15], fill=EDGE)       # legs
    d.rectangle([19, y + 13, 20, y + 15], fill=EDGE)
    if eyes == 'open':
        d.rectangle([12, y + 4, 13, y + 5], fill=GREEN)
        d.rectangle([18, y + 4, 19, y + 5], fill=GREEN)
    elif eyes == 'closed':
        d.line([12, y + 5, 13, y + 5], fill=GREEN)
        d.line([18, y + 5, 19, y + 5], fill=GREEN)
    elif eyes == 'up':
        d.rectangle([13, y + 3, 14, y + 4], fill=GREEN)
        d.rectangle([19, y + 3, 20, y + 4], fill=GREEN)
    if mouth:
        d.line([15, y + 7, 16, y + 7], fill=GREEN)
    return im, d, y


def save(name, frames, ms):
    big = [f.resize((S * Z, S * Z), Image.NEAREST) for f in frames]
    big[0].save(os.path.join(OUT, name), save_all=True, append_images=big[1:], duration=ms, loop=0, optimize=False)


def idle():
    frames = []
    for i in range(12):
        im, d, y = base(dy=1 if i % 6 >= 3 else 0, eyes='closed', mouth=False)
        for k, (x0, y0, sz) in enumerate([(20, 8, 3), (24, 4, 3), (28, 0, 3)]):   # Zzz drifting up
            if k <= (i // 3) % 4 - 1 or (i // 3) % 4 == 3:
                y1 = y0 + (i % 3 == 2)
                d.line([x0, y1, x0 + sz, y1], fill=WHITE)
                d.line([x0 + sz, y1, x0, y1 + sz], fill=WHITE)
                d.line([x0, y1 + sz, x0 + sz, y1 + sz], fill=WHITE)
        frames.append(im)
    save('idle.gif', frames, 180)


def thinking():
    frames = []
    for i in range(12):
        im, d, y = base(eyes='up', mouth=False)
        d.line([15, y + 7, 16, y + 7], fill=GREEN if i % 4 < 2 else SCREEN)   # blinking cursor
        for k in range(3):                                                   # thought dots
            if (i // 2) % 4 > k:
                d.rectangle([12 + k * 4, 6 - k, 13 + k * 4, 7 - k], fill=WHITE)
        frames.append(im)
    save('thinking.gif', frames, 160)


def working():
    frames = []
    for i in range(8):
        im, d, y = base(dy=1 if i % 4 == 2 else 0)
        d.rectangle([9, y - 3, 22, y - 1], fill=YEL)          # hard hat
        d.rectangle([7, y - 1, 24, y - 1], fill=YEL)
        d.rectangle([14, y - 4, 17, y - 4], fill=YEL)
        up = i % 4 < 2                                        # hammer swing
        if up:
            d.line([24, y + 6, 27, y + 2], fill=EDGE)
            d.rectangle([26, y, 29, y + 1], fill=GREY)
        else:
            d.line([24, y + 6, 28, y + 8], fill=EDGE)
            d.rectangle([28, y + 7, 29, y + 10], fill=GREY)
            if i % 4 == 2:
                for sx, sy in [(30, y + 5), (27, y + 12), (31, y + 11)]:
                    d.point([sx, sy], fill=ORANGE)
        frames.append(im)
    save('working.gif', frames, 140)


idle(); thinking(); working()
print('ok', sorted(f for f in os.listdir(OUT) if f.endswith('.gif')))
