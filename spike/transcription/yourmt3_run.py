import sys, os, json, time
sys.path.append(os.path.abspath('amt/src'))
import torch, torchaudio
from collections import Counter
from model_helper import load_model_checkpoint
from utils.audio import slice_padded_array
from utils.note2event import mix_notes
from utils.event2note import merge_zipped_note_events_and_ties_to_notes
ckpt = "mc13_256_g4_all_v7_mt3f_sqr_rms_moe_wf4_n8k2_silu_rope_rp_b36_nops@last.ckpt"
args = [ckpt, '-p', '2024', '-tk', 'mc13_full_plus_256', '-dec', 'multi-t5', '-nl', '26', '-enc', 'perceiver-tf', '-sqr', '1', '-ff', 'moe',
        '-wf', '4', '-nmoe', '8', '-kmoe', '2', '-act', 'silu', '-epe', 'rope', '-rp', '1', '-ac', 'spec', '-hop', '300', '-atc', '1', '-pr', '32']
t0 = time.time()
model = load_model_checkpoint(args=args, device="cpu")
model.eval()
t1 = time.time()
import soundfile as sf
data, sr = sf.read(sys.argv[1], dtype='float32', always_2d=True)
audio = torch.from_numpy(data.T.copy())
audio = torch.mean(audio, dim=0).unsqueeze(0)
audio = torchaudio.functional.resample(audio, sr, model.audio_cfg['sample_rate'])
seg = slice_padded_array(audio, model.audio_cfg['input_frames'], model.audio_cfg['input_frames'])
seg = torch.from_numpy(seg.astype('float32')).unsqueeze(1)
with torch.no_grad():
    pred, _ = model.inference_file(bsz=8, audio_segments=seg)
starts = [model.audio_cfg['input_frames'] * i / model.audio_cfg['sample_rate'] for i in range(seg.shape[0])]
notes_all = []
for ch in range(model.task_manager.num_decoding_channels):
    z, _, _ = model.task_manager.detokenize_list_batches([a[:, ch, :] for a in pred], starts, return_events=True)
    n, _ = merge_zipped_note_events_and_ties_to_notes(z)
    notes_all.append(n)
notes = mix_notes(notes_all)
out = [[round(n.onset, 3), round(n.offset, 3), n.pitch, n.program, n.is_drum] for n in notes]
json.dump({"label": sys.argv[3], "loadSec": t1 - t0, "inferSec": time.time() - t1, "notes": [o for o in out if not o[4]], "programs": Counter(o[3] for o in out)}, open(sys.argv[2], "w"))
print("load", t1 - t0, "infer", time.time() - t1, len(out), Counter(o[3] for o in out))
