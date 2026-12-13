"""Fictional FREQ 01 headphones. Product shots and real camera motion."""
import sys
from pathlib import Path
sys.path.insert(0,str(Path(__file__).parent))
from stage import *
s.render.film_transparent=False
s.world.node_tree.nodes.get('Background').inputs[0].default_value=(.12,.13,.17,1)
s.view_settings.look='AgX - Very High Contrast'
a=mat('Magnesium','C7CBD1',.26,.85)
dark=mat('Graphite','27272B',.27,.64)
leather=mat('Nappa','252429',.47,.05,.03)
silk=mat('Textile','17181C',.53,0,.03)
black=mat('Vinyl','111117',.21,.07)
signal=mat('Signal','FF4A06',.29,.21,.23,.17)
label=mat('Print','EBE6DD')
for ma in [leather,silk]:
    t=ma.node_tree
    n=t.nodes.new('ShaderNodeTexNoise')
    n.inputs['Scale'].default_value=155
    bump=t.nodes.new('ShaderNodeBump')
    bump.inputs['Strength'].default_value=.38
    bump.inputs['Distance'].default_value=.026
    t.links.new(n.outputs['Fac'],bump.inputs['Height'])
    t.links.new(bump.outputs['Normal'],t.nodes.get('Principled BSDF').inputs['Normal'])
hero=joint('FREQ',None,(0,0,0))
for k in [-1,1]:
    cup=joint('Driver',hero,(1.31*k,0,-.726),(0,11,0 if k==1 else 180))
    def ring(name,ma,x,r,h,bev=.025):
        return disk(name,cup,ma,(x,0,0),r,h,(0,90,0),bev)
    ring('Back',dark,.04,.909,.38,.096)
    ring('Machined',a,.226,.875,.088,.034)
    ring('Separator',black,.27,.823,.029,.009)
    ring('Cone',dark,.281,.798,.074,.025)
    ring('Control',black,.321,.716,.03,.015)
    ring('Ceramic',dark,.345,.68,.038,.016)
    ring('Diffuser',silk,-.173,.852,.13)
    for r in [.758,.795,.846]:
        tor('Lathe',cup,a,(.303 if r<.80 else .246,0,0),r,.009,(0,90,0))
    tor('Leather',cup,leather,(-.378,0,0),.672,.267,(0,90,0))
    tor('Welt',cup,silk,(-.40,0,0),.936,.009,(0,90,0))
    tor('Trim',cup,signal,(.365,0,0),.665,.008,(0,90,0))
    for j in range(70):
        th=2*pi*j/70
        y,z=.745*cos(th),.745*sin(th)
        disk('Bore',cup,black,(.32,y,z),.014,.016,(0,90,0),.004)
    text3('Logo',cup,label,(.367,0,0),'FREQ',.247,(90,0,90))
    text3('Model',cup,a,(.367,0,-.158),'H I - F I    /    0 1',.059,(90,0,90))
    for j in range(3): box('Dot',cup,signal,(.373,(j-1)*.056,.222),(.014,.028,.065),.005,(0,0,0))
    for m in (-1,1):
        line('Yoke',cup,a,[(.008,.905*m,-.03),(.005,.88*m,.312),(0,.55*m,.827),(0,0,1.008)],.057)
        disk('Pivot',cup,a,(0,.92*m,-.024),.126,.133,(90,0,0),.023)
        disk('Lock',cup,black,(0,.989*m,-.024),.075,.018,(90,0,0),.006)
    box('Post',cup,a,(0,0,1.136),(.146,.301,.311),.057)
    box('Detent',cup,signal,(0,0,1.296),(.197,.417,.263),.065)
    box('Bridge',hero,dark,(k*1.551,0,.778),(.231,.572,.532),.088)
    for j in range(5): box('Index',hero,a,(k*1.672,0,.671+j*.045),(.006,.123 if j else .23,.013),.002)
# Swept, rounded headband section
def band(name,r,half,thick,ma):
    verts=[]
    faces=[]
    for i in range(97):
        u=(pi+.16)*i/96-.08
        for j in range(32):
            a=2*pi*j/32
            v=lambda x: math.copysign(abs(x)**.55,x)
            d=r+thick*v(sin(a))
            verts.append((d*cos(u),half*v(cos(a)),d*sin(u)+.947))
            if i:
                p=i*32+j
                q=i*32+(j+1)%32
                faces.append((p-32,p,q,q-32))
    me=b.data.meshes.new(name)
    me.from_pydata(verts,[],faces)
    o=obj(name,me,hero,(0,0,0))
    finish(o,name,ma,hero,(0,0,0),(0,0,0))
band('Arch',1.573,.283,.097,dark)
band('Padding',1.423,.308,.112,leather)
band('Apex',1.652,.27,.028,a)
cam=camera((7,-10,3),(0,0,.38),6.1)
cam.data.type='PERSP'
cam.data.lens=57
wallmat=mat('Cyclorama','FF4617',.96,0,0)
wall=box('Wall',None,wallmat,(0,6,0),(200,.1,200),.001)
light('Left strip',(-4.2,-3.3,4.1),(0,0,1),632,.85,(.88,.93,1),6)
light('Top strip',(2.4,-1.7,5.3),(0,0,0),352,3.8,(1,.91,.78),1)
light('Silver strip',(4.8,2,1.5),(0,0,0),745,1,(1,.86,.72),4)
light('Accent',(-3,2,-1),(0,0,0),716,1.3,(1,.24,.085),2.6)
spot=light('Paper wash',(-3,2,3),(1,5,0),480,3,(1,.31,.095))
def angle(i,t=0):
    col,rot,loc,at,lens=[
        ('FE5417',(-12,23,-7),(6,-10,3),(.11,0,.31),48),
        ('E12805',(9,-23,-5),(6,-8,3),(1.21,-.1,.364),111),
        ('C42407',(-29,12,16),(2,-9,-3),(.1,.04,.02),53),
        ('FF480E',(18,-26,-18),(7,-9,6),(.27,.2,.29),55),
        ('2457FF',(-20,27,0),(4,-10,3),(0,0,.51),71),
        ('C5D6A9',(32,-39,-17),(6,-8,3),(.68,-.1,.22),98)
    ][i]
    hero.rotation_euler=tuple(map(rad,(rot[0],rot[1]+t*13,rot[2]+t*31)))
    wallmat.node_tree.nodes.get('Principled BSDF').inputs['Base Color'].default_value=rgb(col)
    spot.data.color=(1,.31,.095) if i<4 else (.9,.97,1)
    spot.location=(-3 if i%2==0 else -6,2,3 if i!=2 else -3)
    mount(cam,loc,at)
    cam.data.lens=lens
    s.view_settings.exposure=-.56
    if i==1: s.view_settings.exposure=-1.24
    if i==3: s.view_settings.exposure=-.16
mode=os.getenv('MODE','shots')
if mode=='shots':
    for i in range(6):
        angle(i)
        render(f'build/f{i}.png',800,480,14)
elif mode=='film':
    for f in range(96):
        u=f/96
        i=0 if f<37 else 1 if f<58 else 3
        t=sin(u*pi*2-.5)
        angle(i,t)
        cam.data.lens*=.75 if i==1 else .755
        render(f'build/v{f:03}.png',540,960,9)
