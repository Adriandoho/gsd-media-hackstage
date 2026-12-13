"""CLAC / 01. Hinged camera-department collectible, fully local animation."""
from pathlib import Path
import sys
sys.path.insert(0,str(Path(__file__).parent))
from stage import *
yellow=mat('Taxi / cast vinyl','FFAD00',.255,0,.26)
gold=mat('Mango reveal','EB6705')
ink=mat('Noir / piano','10101A',.16,.22,.46)
soft=mat('Midnight rubber','191923',.46,0,.06)
chalk=mat('Warm white enamel','FFF6DC',.26)
glint=mat('Studio reflection','FFFFFF',.18,glow=.55)
orange=mat('Signal vermilion','FF360A',.26,0,.3)
red=mat('Hot lens','FF2104',.16,0,.45,.5)
jacket=mat('Indigo / satin','24263C',.39,0,.2)
rib=mat('Cuffs','101323',.51)
denim=mat('Padded twill','393957',.5)
alloy=mat('Brushed alloy','B2B4C4',.25,.84)
root=joint('CLAC • pivot',None,(0,0,0))
body=joint('Bounce',root,(0,0,.74))
head=joint('Head | tilt',body,(0,-.02,1.97))
# Clapper has a wraparound ABS shell with a parting line, riveted hinge and sliding flag.
box('Rear cap',head,gold,(0,.38,0),(2.93,.7,1.68),.316)
box('Parting seam',head,soft,(0,.235,.018),(2.98,.49,1.68),.23)
box('Face',head,yellow,(0,-.147,0),(3.04,1.198,1.77),.36)
box('Strike plate',head,soft,(0,-.02,.824),(3.05,1.24,.235),.103)
hinge=joint('SLATE | clack',head,(-1.27,0,1.015))
box('Slate',hinge,soft,(1.27,-.02,.078),(3.13,1.27,.359),.104)
# Slashes cut from individual parallelepipeds, slightly proud of the surface.
def slash(i,x):
    verts=[(x+u+z*.65,y,.078+z) for y in (-.661,-.641) for u,z in ((-.157,-.135),(.157,-.135),(.157,.135),(-.157,.135))]
    me=b.data.meshes.new('Diagonal')
    me.from_pydata(verts,[],[(0,1,2,3),(7,6,5,4),(1,0,4,5),(2,1,5,6),(3,2,6,7),(0,3,7,4)])
    o=obj('Inlay %02d'%i,me,hinge,(0,0,0))
    finish(o,o.name,chalk,hinge,(0,0,0),(0,0,0),.008)
    box('Top stripe',hinge,chalk,(x+.087,-.02,.258),(.309,1.062,.006),.006)
    back=o.copy()
    s.collection.objects.link(back)
    back.location.y=1.30
for i in range(4): slash(i,.575+.635*i)
box('Hinge',head,ink,(-1.265,-.662,.865),(.539,.129,.563),.064)
for r,y,a in [(.211,-.737,alloy),(.178,-.765,orange),(.084,-.799,soft),(.048,-.82,alloy)]:
    disk('Hinge pin',head,a,(-1.266,y,.926),r,.05,bev=.009)
eyes=[]
for side in (-1,1):
    x=side*.525
    eye=joint('Look '+str(side),head,(x,-.747,.04))
    eyes.append(eye)
    egg('Eye',eye,ink,(0,0,0),(.146,.073,.279))
    egg('Catch',eye,glint,(-.047,-.063,.104),(.039,.017,.05))
    for j in range(2):
        egg('Cheek slashes',head,orange,(side*(.83+j*.105),-.746,-.21),(.03,.015,.075),(0,27,0))
    for r,dx,a in [(.354,1.502,soft),(.282,1.548,orange),(.182,1.595,gold),(.132,1.637,ink),(.067,1.681,red)]:
        disk('Side dial',head,a,(side*dx,-.043,.062),r,.09,(0,90,0),.022)
    for dx in [-.11,0,.11]:
        box('Vents',head,soft,(side*1.516,dx-.038,-.405),(.014,.042,.14),.006,(20,0,0))
line('Grin',head,soft,[(-.203,-.749,-.214),(-.065,-.756,-.308),(.125,-.756,-.304),(.262,-.75,-.176)],.037)
line('Brow',head,soft,[(-.738,-.746,.428),(-.547,-.75,.487),(-.387,-.75,.44)],.038)
line('Brow',head,soft,[(.372,-.75,.459),(.531,-.75,.488),(.696,-.748,.554)],.038)
text3('Rear logotype',head,soft,(0,.736,.043),'GSD',.89,(90,0,180))
text3('Run',head,soft,(0,.737,-.367),'M E D I A    /    0 1',.126,(90,0,180))
for x in (-1.04,1.04):
    for z in (.48,-.45): disk('Service screw',head,soft,(x,.731,z),.052,.019,bev=.006)
# Puffer with raised collar, seam tapes, tiny two-stripe badge.
egg('Puffer',body,jacket,(0,0,.551),(.788,.545,.693))
egg('Ribbed waist',body,rib,(0,0,.132),(.672,.481,.179))
egg('Collar',body,orange,(0,.06,1.008),(.833,.626,.241))
tor('Hood welt',body,gold,(0,.05,1.051),.678,.078)
line('Zip',body,rib,[(0,-.417,.12),(0,-.548,.53),(0,-.47,.932)],.032)
box('Zip slider',body,alloy,(0,-.541,.828),(.108,.053,.136),.019)
pull=joint('Zip | follow through',body,(0,-.59,.841))
box('Pull tab',pull,orange,(0,0,-.125),(.085,.044,.296),.021)
box('Eyelet',pull,soft,(0,-.025,-.219),(.04,.018,.052),.008)
for i in range(2): box('Crew ID',body,chalk,(.266+.117*i,-.503+i*.034,.69),(.076,.03,.203),.013,(0,29,18))
arms=[]
for k in [-1,1]:
    shoe=joint('Trainer',root,(k*.458,-.06,.22),(0,0,k*15))
    egg('Trouser',body,soft,(k*.404,.025,-.118),(.29,.34,.335))
    box('Outsole',shoe,soft,(0,-.064,-.107),(.829,1.126,.2),.098)
    box('Midsole',shoe,chalk,(0,-.079,-.027),(.847,1.14,.186),.09)
    box('Leather',shoe,yellow,(0,-.036,.138),(.81,1.054,.46),.218)
    box('Tongue',shoe,soft,(0,-.227,.254),(.501,.548,.238),.11, (17,0,0))
    for j in range(2):
        line('Lace',shoe,chalk,[(-.212,-.479+j*.126,.355+j*.04),(0,-.523+j*.125,.382+j*.051),(.212,-.479+j*.126,.355+j*.04)],.035)
    box('Heel tab',shoe,orange,(0,.47,.216),(.154,.055,.26),.026)
    arm=joint('Shoulder '+str(k),body,(k*.625,0,.806))
    arms.append(arm)
    egg('Sleeve',arm,jacket,(k*.101,-.025,-.298),(.321,.372,.485),(0,-k*16,0))
    disk('Wrist',arm,rib,(k*.194,-.082,-.612),.266,.19,(0,-k*13,0),.049)
    tor('Cuff piping',arm,orange,(k*.207,-.082,-.666),.249,.025,(0,-k*13,0))
    hand=joint('Glove',arm,(k*.224,-.103,-.918))
    egg('Palm',hand,chalk,(0,0,0),(.285,.219,.291))
    if k==1:
        for f,angle in [(1,0),(27,0),(36,-60),(44,-55),(60,-55),(67,0),(80,0)]:
            pose(hand,f,(0,angle,0))
    for j in range(3):
        long=k==1 and j>0
        finger=egg('Finger',hand,chalk,((j-1)*(.169 if long else .151),-.091,-(.307 if long else .112)),(.105,.142,.27 if long else .17),(0,(-12 if j==2 else 13) if long else 0,0))
        if long:
            for f,mul in [(1,0),(28,0),(35,1),(60,1),(68,0),(80,0)]:
                pose(finger,f,pos=((j-1)*.177,-.091,-.105-.212*mul),sc=(1,1,.6+.4*mul))
    egg('Thumb',hand,chalk,(-k*.184,-.18,.009),(.123,.112,.187),(0,-k*30,0))
# Settle, crouch, pry open, clap, rebound, flash two fingers, settle.
for f,z,lean,yaw,squash in [(1,.74,0,0,1),(8,.76,-2,2,1),(15,.58,7,-9,.92),(21,.795,-4,4,1.026),(24,.603,4,2,.945),(28,.819,-5,-5,1.014),(35,.731,-3,-4,.993),(43,.754,-4,-4,1),(59,.745,-4,-3,1),(69,.713,2,1,.993),(77,.74,0,0,1),(80,.74,0,0,1)]:
    pose(body,f,(0,lean,yaw),(0,0,z),(1,1,squash))
for f,tilt,turn,nod in [(1,-4,-2,0),(7,-4,-2,0),(14,6,-6,9),(20,-6,6,-6),(23,3,2,13),(27,-5,0,-5),(33,0,4,2),(39,-6,5,0),(50,-5,5,0),(62,-5,4,0),(71,0,-4,2),(77,-4,-2,0),(80,-4,-2,0)]:
    pose(head,f,(nod,tilt,turn))
for f,opening in [(1,9),(10,9),(15,3),(21,24),(22,18),(23,0),(25,4),(28,0),(35,9),(44,12),(62,10),(70,5),(78,9),(80,9)]:
    pose(hinge,f,(0,-opening,0))
for i,eye in enumerate(eyes):
    for f,sz in [(1,1),(12,1),(15,.13),(18,1.12),(21,1),(23,.07),(25,.1),(28,1),(40,1),(42,.085 if i else 1),(48,.085 if i else 1),(51,1),(80,1)]:
        pose(eye,f,sc=(1,1,sz))
for f,l,r in [(1,10,-16),(10,13,-13),(16,2,-9),(21,44,-49),(25,5,-12),(29,19,-68),(35,8,-110),(41,13,-91),(49,12,-99),(59,12,-98),(69,7,-7),(75,11,-21),(80,10,-16)]:
    pose(arms[0],f,(-18,l,-9))
    pose(arms[1],f,(-25 if r>-80 else -10,r,-20 if r<-80 else 8))
for f,v in [(1,-6),(16,12),(22,-21),(26,26),(31,-18),(38,9),(44,-8),(61,-5),(70,7),(77,-6),(80,-6)]: pose(pull,f,(-6,v,0))
for f,name in [(1,'Listen'),(15,'Wind-up'),(21,'Open'),(23,'CLACK'),(28,'Recoil'),(43,'Two fingers'),(77,'Settle')]:
    s.timeline_markers.new(name,frame=f)
s.frame_end=80
cam=camera((-3.4,-14,5.03),(0,0,2.61),6.06)
light('Key silk',(-4.3,-4.5,7.8),(0,0,2),618,4.2,(1,.89,.76))
light('Tall softbox',(5,-3.3,4),(0,0,2),221,2,(.79,.86,1),4.8)
light('Warm rim',(1.3,3,6.6),(0,0,2.7),1020,3,(1,.71,.45))
light('Edge',(-4,1.3,3.8),(0,0,1.6),340,1,(.61,.74,1),4.5)
s.frame_set(39)
mode=os.getenv('MODE','check')
if mode=='check':
    for f in [39,1,21,23,44,35,22]:
        s.frame_set(f)
        render(f'build/look{f}.png',500,500,6)
elif mode=='final':
    s.render.resolution_x=s.render.resolution_y=1000
    s.cycles.samples=48
    b.context.preferences.filepaths.save_version=0
    b.ops.wm.save_as_mainfile(filepath=str(out/'model/Clac.blend'))
    for i,angle in enumerate([0,47,105,182,239,308]):
        root.rotation_euler.z=rad(angle)
        render(f'assets/clac{i}.png',1000 if not i else 640,1000 if not i else 640,24)
elif mode=='portrait':
    s.render.film_transparent=False
    cam.data.ortho_scale=7.65
    mount(cam,(-3.4,-14,4.78),(0,0,2.36))
    cobalt=mat('Ink cyclorama','3640B7',.77,0,0)
    box('Floor',None,cobalt,(0,0,-.116),(200,200,.22))
    box('Return',None,cobalt,(0,7,10),(200,.1,50))
    for j,angle in enumerate([0,47,182,308]):
        root.rotation_euler.z=rad(angle)
        render(f'build/p{j}.png',540,960,16)
elif mode=='orbit':
    for f in range(96):
        u=f/95
        root.rotation_euler.z=2*pi*(u-.8*sin(2*pi*u)/(2*pi))
        render(f'build/o{f:03}.png',640,640,10)
elif mode=='motion':
    for f in range(1,81):
        s.frame_set(f)
        render(f'build/m{f:03}.png',640,640,10)
elif mode=='glb':
    b.ops.object.select_all(action='DESELECT')
    for o in s.objects:
        o.select_set(o.type=='CURVE')
        if o.type=='CURVE': b.context.view_layer.objects.active=o
    b.ops.object.convert(target='MESH')
    for o in s.objects: o.select_set(o.type in {'MESH','EMPTY'})
    b.ops.export_scene.gltf(export_anim_scene_split_object=False,filepath=str(out/'model/Clac.glb'),export_format='GLB',use_selection=True,export_apply=True,export_animation_mode='SCENE',export_frame_range=True)
