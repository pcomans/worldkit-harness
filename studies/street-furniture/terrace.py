"""Movable terrace furniture. Centre the feet on the anchor, facing -Y."""
from math import cos, sin, tau


def furniture(p, width, depth, item):
    radius = width / 2
    detail = (32, 16, 10, 6)[p.lod]
    if item == "chair":
        # Powder-coated bent tubes carrying timber seat and curved back slats.
        side = width / 2 - 0.04
        if p.lod < 2:
            for x in (-side, side):
                for sign in (-1, 1):
                    toe = (x, sign * (depth / 2 - .045), .015)
                    seat = (x * .88, sign * .156, .433)
                    p.rod("Tube", "iron", toe, seat, .016)
                    if p.lod == 0:
                        p.pin("Glide", "tire", *toe, .021, .03, 8, "z")
                    if sign == 1:
                        p.rod("Upright", "iron", seat, (x, depth/2-.025, .866), .016)
                p.box("Rail", "iron", x*.88, 0, .42, .028, .39, .026)
            for i in range(6):
                p.box("Slat", "ash", 0, (i-2.5)*.073, .454, width, .064, .028, .006)
            for i in range(3):
                p.box("Back", "ash", 0, .18+.014*i, .681+.069*i, width, .027, .058, .005)
            return
        p.box("Seat", "ash", 0, 0, .45, width, .42, .045)
        p.box("Back", "ash", 0, .205, .67, width, .045, .45)
        for x in (-side,side):
            p.box("Frame", "iron", x, 0, .22, .034, .35, .44)
    elif item == "table":
        p.pin("Top", "cream", 0, 0, .748, radius, .036, detail, "z")
        p.pin("Support", "iron", 0, 0, .38, .05, .72, max(6,detail//2), "z")
        p.pin("Foot", "iron", 0, 0, .022, .265, .044, detail, "z")
        if p.lod < 2:
            p.pin("Apron", "aqua", 0, 0, .717, radius-.009, .028, detail, "z")
            p.pin("Collar", "steel", 0, 0, .075, .072, .072, 12, "z")
    elif item == "parasol":
        p.pin("Pole", "iron", 0, 0, 1.39, .031, 2.78, 10, "z")
        p.pin("Base", "iron", 0, 0, .052, .28, .104, detail, "z")
        for i in range(8):
            a, b = i*tau/8, (i+1)*tau/8
            def rib(t):
                return (radius*cos(t), radius*sin(t), 2.14)
            # Each sail has a hem and a closed underside.
            top = [(0,0,2.738), rib(a), rib(b)]
            corners = [(x,y,z-.023) for x,y,z in top] + top
            faces = [(2,1,0),(3,4,5),(0,1,4,3),(1,2,5,4),(2,0,3,5)]
            p.part("Canvas", "aqua" if i%2 else "cream", corners, faces, (0,0,0))
            if p.lod < 2:
                x,y,z = rib(a)
                p.rod("Rib", "iron", (0,0,2.689), (x,y,z-.03), .012)
                if p.lod == 0:
                    p.rod("Brace", "steel", (0,0,1.89), (.44*x,.44*y,2.423), .009)
        if p.lod == 0:
            p.pin("Finial", "steel", 0, 0, 2.79, .061, .068, 16, "z")
    else:
        raise ValueError(f"Unknown terrace furniture {item}")
