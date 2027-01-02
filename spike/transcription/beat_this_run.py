import sys, json, time
from beat_this.inference import File2Beats
t=time.time()
f2b = File2Beats(checkpoint_path="final0", device="cpu", dbn=False)
beats, downbeats = f2b(sys.argv[1])
json.dump({"beats": [float(x) for x in beats], "downbeats": [float(x) for x in downbeats], "sec": time.time()-t}, open(sys.argv[2], "w"))
print("sec", time.time()-t)
