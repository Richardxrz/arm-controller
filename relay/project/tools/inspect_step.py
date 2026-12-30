from pathlib import Path
import OCP
from OCP.XCAFDoc import XCAFDoc_DocumentTool,XCAFDoc_ShapeTool
from OCP.BRepGProp import BRepGProp
from OCP.STEPCAFControl import STEPCAFControl_Reader
from OCP.TDocStd import TDocStd_Document
from OCP.TCollection import TCollection_ExtendedString
from OCP.TDF import TDF_Label
from OCP.OCP.collections import Sequence_TDF_Label as TDF_LabelSequence
from OCP.TDataStd import TDataStd_Name
from OCP.BRepBndLib import BRepBndLib
from OCP.Bnd import Bnd_Box
from OCP.GProp import GProp_GProps
from OCP.TopLoc import TopLoc_Location
from OCP.TopAbs import TopAbs_SOLID
from OCP.TopExp import TopExp_Explorer
from OCP.TopoDS import TopoDS
from OCP.IFSelect import IFSelect_RetDone
import numpy as np
def getname(lbl):
 a=TDataStd_Name()
 return a.Get().ToExtString() if lbl.FindAttribute(TDataStd_Name.GetID_s(),a) else '<none>'
def locmatrix(t):
 m=t.Transformation()
 return np.array([[m.Value(i,j) for j in range(1,5)] for i in range(1,4)])
def exactbbox(shape):
 b=Bnd_Box()
 BRepBndLib.AddOptimal_s(shape,b,False,False)
 return np.array([[f.X(),f.Y(),f.Z()] for f in [b.CornerMin(),b.CornerMax()]])
def mc(shape):
 prop=GProp_GProps()
 BRepGProp.VolumeProperties_s(shape,prop,1.e-8,True,False)
 pt=prop.CentreOfMass();c=np.array([pt.X(),pt.Y(),pt.Z()])
 I=prop.MatrixOfInertia()
 return prop.Mass(),c,np.array([[I.Value(i,j) for j in range(1,4)] for i in range(1,4)])
def openstep(p):
 doc=TDocStd_Document(TCollection_ExtendedString('MDTV-XCAF'))
 tool=XCAFDoc_DocumentTool.ShapeTool_s(doc.Main())
 r=STEPCAFControl_Reader()
 r.SetNameMode(True);r.SetColorMode(True)
 status=r.ReadFile(str(p))
 assert status==IFSelect_RetDone,status
 assert r.Transfer(doc)
 free=TDF_LabelSequence()
 tool.GetFreeShapes(free)
 def walk(lb,loc,path):
  if tool.IsReference_s(lb):
   loc=loc.Multiplied(tool.GetLocation_s(lb))
   obj=TDF_Label()
   assert tool.GetReferredShape_s(lb,obj)
   lb=obj
  path=path+[getname(lb)]
  if tool.IsAssembly_s(lb):
   seq=TDF_LabelSequence()
   tool.GetComponents_s(lb,seq)
   for i in range(1,seq.Length()+1):yield from walk(seq.Value(i),loc,path)
  else:
   shape=tool.GetShape_s(lb)
   yield path,shape.Moved(loc),locmatrix(loc),shape
 for i in range(1,free.Length()+1):
  yield from walk(free.Value(i),TopLoc_Location(),[])
