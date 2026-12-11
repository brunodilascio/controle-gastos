import cadquery as cq, sys
OUT=sys.argv[1]
OY=3.53  # footprint origin (layout y), midway between shell-leg slots
def Y(y): return -(y-OY)          # layout y (down, toward mating face) -> KiCad 3D Y (up)
def box(x0,x1,y0,y1,z0,z1):
    ya,yb=sorted((Y(y0),Y(y1)))
    return cq.Workplane("XY").box(x1-x0,yb-ya,z1-z0,centered=False).translate((x0,ya,z0))
def stadium(w,h,yfront,yrear,zc):
    s=cq.Workplane("XZ").slot2D(w,h).extrude(abs(yfront-yrear))
    bb=s.val().BoundingBox()
    ya=min(Y(yfront),Y(yrear))
    return s.translate((0,ya-bb.ymin,zc-(bb.zmin+bb.zmax)/2))

YF=9.90       # mating face (layout y)
YR=0.40       # rear of body
ZC=1.75       # receptacle centre line above PCB
# ---- metal shell ----
outer=stadium(8.94,3.16,YF,YF-2.8,ZC)                 # front stadium collar
rear =box(-4.60,4.60,YF-2.8,YR,0.0,3.46).edges("|Y").fillet(0.35)
shell=outer.union(rear)
cav  =stadium(8.34,2.56,YF+0.1,YF-6.15,ZC)            # plug cavity 6.15 deep
shell=shell.cut(cav)
# hollow rear part to leave room for housing (housing fills it)
for sx in (-1,1):   # legs: front 1.00 wide, rear 0.80 wide, T=0.20
    shell=shell.union(box(sx*4.40 if sx>0 else -4.60, 4.60 if sx>0 else -4.40, 6.26-0.50,6.26+0.50,-1.60,0.6))
    shell=shell.union(box(sx*4.40 if sx>0 else -4.60, 4.60 if sx>0 else -4.40, 0.80-0.40,0.80+0.40,-1.49,0.6))
# ---- insulator (LCP, black): tongue + rear block + posts ----
tongue=box(-3.345,3.345,YF-1.6,YF-6.15-0.01,ZC-0.30,ZC+0.30).edges("|Z").fillet(0.25)
back =box(-4.30,4.30,YR+0.05,YF-6.15,0.05,3.25)
ins=tongue.union(back)
for x in (-3.725,3.725):
    ins=ins.union(cq.Workplane("XY").circle(0.30).extrude(0.65).translate((x,Y(2.16),-0.60)))
shell=shell.cut(back)  # shell already enclosing; keep clean
# ---- contacts (gold) ----
P=[]
for i in range(12):
    x=-2.75+0.5*i
    for zz in (ZC+0.30,ZC-0.30-0.02):          # tongue contact strips top/bottom
        P.append(box(x-0.125,x+0.125,YF-2.0,YF-6.0,zz,zz+0.02))
    # A-row SMT tails toward rear
    P.append(box(x-0.125,x+0.125,0.0,YR+0.3,0.0,0.15))
    P.append(box(x-0.125,x+0.125,YR+0.15,YR+0.30,0.0,1.2))
# B-row through-hole pins
up={-3.05:"B12",-1.2:"B9",-0.4:"B7",0.4:"B6",1.2:"B4",3.05:"B1"}
lo=[-2.4,-1.6,-0.8,0.8,1.6,2.4]
for x in up: P.append(box(x-0.15,x+0.15,1.51-0.15,1.51+0.15,-1.50,0.3))
for x in lo: P.append(box(x-0.15,x+0.15,2.16-0.15,2.16+0.15,-1.50,0.3))
pins=P[0]
for p in P[1:]: pins=pins.union(p)

asm=cq.Assembly(name="UBSR31H1-24SGXX")
asm.add(shell,name="shell",color=cq.Color(0.80,0.80,0.82))
asm.add(ins,name="insulator",color=cq.Color(0.10,0.10,0.10))
asm.add(pins,name="contacts",color=cq.Color(0.86,0.70,0.25))
asm.export(OUT+"/UBSR31H1-24SGXX.step")
asm.export(OUT+"/UBSR31H1-24SGXX.wrl","VRML")
cq.exporters.export(shell.union(ins).union(pins), OUT+"/_preview.stl")
print("ok")
