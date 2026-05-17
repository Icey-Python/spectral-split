import React, { useState, useRef, useEffect } from 'react';
import { UploadCloud, Music, Play, Pause, Loader2, Download, AlertCircle } from 'lucide-react';
import * as ort from 'onnxruntime-web';
import { DemucsProcessor, CONSTANTS } from 'demucs-web';

ort.env.wasm.wasmPaths = 'https://cdn.jsdelivr.net/npm/onnxruntime-web@1.26.0/dist/';

interface Stems {
  [key: string]: string; // "vocals": "blob:http://...", "drums": "blob:http://..."
}

function encodeWAV(leftChannel: Float32Array, rightChannel: Float32Array, sampleRate: number): string {
  const length = leftChannel.length + rightChannel.length;
  const buffer = new ArrayBuffer(44 + length * 2);
  const view = new DataView(buffer);

  const writeString = (v: DataView, offset: number, string: string) => {
    for (let i = 0; i < string.length; i++) {
      v.setUint8(offset + i, string.charCodeAt(i));
    }
  };

  writeString(view, 0, 'RIFF');
  view.setUint32(4, 36 + length * 2, true);
  writeString(view, 8, 'WAVE');
  writeString(view, 12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, 2, true); // 2 channels
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2 * 2, true); // byteRate
  view.setUint16(32, 4, true); // blockAlign
  view.setUint16(34, 16, true); // bitsPerSample

  writeString(view, 36, 'data');
  view.setUint32(40, length * 2, true);

  const interleaved = new Float32Array(length);
  for (let i = 0, j = 0; i < leftChannel.length; i++) {
    interleaved[j++] = leftChannel[i];
    interleaved[j++] = rightChannel[i];
  }

  let offset = 44;
  for (let i = 0; i < interleaved.length; i++, offset += 2) {
    let s = Math.max(-1, Math.min(1, interleaved[i]));
    view.setInt16(offset, s < 0 ? s * 0x8000 : s * 0x7FFF, true);
  }

  const blob = new Blob([view], { type: 'audio/wav' });
  return URL.createObjectURL(blob);
}

export default function App() {
  const [file, setFile] = useState<File | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [isProcessing, setIsProcessing] = useState(false);
  const [stems, setStems] = useState<Stems | null>(null);
  const [error, setError] = useState<string | null>(null);
  
  const [downloadProgress, setDownloadProgress] = useState<{loaded: number, total: number} | null>(null);
  const [processingProgress, setProcessingProgress] = useState<number>(0);

  const handleDragOver = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragging(true);
  };

  const handleDragLeave = () => setIsDragging(false);

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragging(false);
    if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
      setFile(e.dataTransfer.files[0]);
      setError(null);
      setStems(null);
    }
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.files && e.target.files.length > 0) {
      setFile(e.target.files[0]);
      setError(null);
      setStems(null);
    }
  };

  const processAudio = async () => {
    if (!file) return;
    setIsProcessing(true);
    setError(null);
    setStems(null);
    setDownloadProgress(null);
    setProcessingProgress(0);

    try {
      ort.env.wasm.numThreads = navigator.hardwareConcurrency || 4;
      
      let backend = 'wasm';
      if ('gpu' in navigator) {
        try {
          const adapter = await (navigator as any).gpu.requestAdapter();
          if (adapter) {
            backend = 'webgpu';
            (ort.env as any).webgpu = { powerPreference: 'high-performance' };
          }
        } catch(e) {}
      }
      
      const processor = new DemucsProcessor({
        ort: ort as any,
        onProgress: ({ progress }) => {
          setProcessingProgress(progress);
        },
        onDownloadProgress: (loaded, total) => {
          setDownloadProgress({loaded, total});
        }
      });

      await processor.loadModel(CONSTANTS.DEFAULT_MODEL_URL);

      const audioContext = new (window.AudioContext || (window as any).webkitAudioContext)({ sampleRate: CONSTANTS.SAMPLE_RATE });
      const arrayBuffer = await file.arrayBuffer();
      const audioBuffer = await audioContext.decodeAudioData(arrayBuffer);
      const leftChannel = audioBuffer.getChannelData(0);
      const rightChannel = audioBuffer.numberOfChannels > 1 ? audioBuffer.getChannelData(1) : leftChannel;

      const result = await processor.separate(leftChannel, rightChannel);
      
      const resStems: Stems = {};
      for (const track of CONSTANTS.TRACKS) {
        const t = (result as any)[track];
        if (t && t.left && t.right) {
          resStems[track] = encodeWAV(t.left, t.right, CONSTANTS.SAMPLE_RATE);
        }
      }

      setStems(resStems);
    } catch (err: any) {
      console.error(err);
      setError(err.message || 'An unexpected error occurred during processing.');
    } finally {
      setIsProcessing(false);
    }
  };

  const stemKeys = stems ? Object.keys(stems).filter(k => typeof stems[k] === 'string') : [];

  return (
    <div className="min-h-screen bg-[#050505] text-[#f5f5f5] font-sans selection:bg-[#F27D26] selection:text-black">
      {/* Immersive background decoration */}
      <div className="fixed inset-0 overflow-hidden pointer-events-none z-0">
        <div className="absolute top-[-10%] left-[-10%] w-[50%] h-[50%] rounded-full bg-[#F27D26] opacity-[0.05] blur-[100px]"></div>
        <div className="absolute bottom-[-20%] right-[-10%] w-[60%] h-[60%] rounded-full bg-[#1e40af] opacity-[0.05] blur-[120px]"></div>
      </div>

      <main className="relative z-10 max-w-4xl mx-auto px-6 py-16 md:py-24">
        <header className="mb-16 text-center space-y-4">
          <div className="inline-flex items-center justify-center p-3 mb-4 rounded-full bg-white/5 border border-white/10 backdrop-blur-md">
            <Music className="w-6 h-6 text-[#F27D26]" />
          </div>
          <h1 className="text-4xl md:text-6xl font-semibold tracking-tighter text-transparent bg-clip-text bg-gradient-to-br from-white to-white/50 pb-2">
            Spectral Split
          </h1>
          <p className="text-white/40 text-sm md:text-base tracking-wide uppercase font-medium max-w-md mx-auto">
            AI-powered stem separation. Isolate vocals, drums, bass, and instruments directly in your browser. Free and private.
          </p>
        </header>

        {/* Upload Zone */}
        {!stems && (
          <div className="animate-in fade-in slide-in-from-bottom-4 duration-1000">
            <div 
              onDragOver={handleDragOver}
              onDragLeave={handleDragLeave}
              onDrop={handleDrop}
              className={`
                relative w-full aspect-video md:aspect-[2.5/1] 
                rounded-[32px] border-2 border-dashed 
                flex flex-col items-center justify-center gap-4 transition-all duration-300 ease-out
                ${isDragging 
                  ? 'border-[#F27D26] bg-[#F27D26]/5 scale-[1.02]' 
                  : 'border-white/10 bg-white/5 hover:bg-white/10'
                }
                ${isProcessing ? 'opacity-50 pointer-events-none' : 'cursor-pointer'}
              `}
              onClick={() => !isProcessing && document.getElementById('fileUpload')?.click()}
            >
              <input 
                id="fileUpload" 
                type="file" 
                accept="audio/*" 
                className="hidden" 
                onChange={handleFileChange}
              />
              
              {!isProcessing && !file && (
                <>
                  <div className="w-16 h-16 rounded-full bg-white/5 flex items-center justify-center border border-white/10">
                    <UploadCloud className="w-8 h-8 text-white/40" />
                  </div>
                  <div className="text-center">
                    <p className="text-lg font-medium text-white/80">Select or drop audio</p>
                    <p className="text-sm text-white/40 mt-1">MP3, WAV, FLAC, OGG supported</p>
                  </div>
                </>
              )}

              {!isProcessing && file && (
                <div className="flex flex-col items-center gap-6">
                  <div className="flex items-center gap-4 px-6 py-3 rounded-full bg-white/5 border border-white/10">
                    <Music className="w-5 h-5 text-[#F27D26]" />
                    <span className="font-medium truncate max-w-[200px] text-white/80">{file.name}</span>
                    <span className="text-sm text-white/40">{(file.size / (1024 * 1024)).toFixed(2)} MB</span>
                  </div>
                  <button 
                    onClick={(e) => {
                      e.stopPropagation();
                      processAudio();
                    }}
                    className="group relative px-8 py-4 bg-white text-black font-semibold rounded-full overflow-hidden transition-all hover:scale-105"
                  >
                    <div className="absolute inset-0 w-full h-full bg-[#F27D26] origin-bottom scale-y-0 transition-transform duration-300 group-hover:scale-y-100"></div>
                    <span className="relative flex items-center gap-2">
                       Split Stems Local
                    </span>
                  </button>
                </div>
              )}

              {isProcessing && (
                <div className="flex flex-col items-center gap-6 w-full max-w-md px-8">
                  <Loader2 className="w-10 h-10 text-[#F27D26] animate-spin" />
                  <div className="text-center w-full space-y-4">
                    {downloadProgress && downloadProgress.loaded < downloadProgress.total ? (
                      <>
                        <p className="font-medium">Downloading AI Model (172MB)...</p>
                        <div className="w-full bg-white/10 h-2 rounded-full overflow-hidden">
                          <div 
                            className="bg-[#F27D26] h-full transition-all duration-300"
                            style={{ width: `${(downloadProgress.loaded / downloadProgress.total) * 100}%` }}
                          />
                        </div>
                        <p className="text-sm text-white/40">{(downloadProgress.loaded / 1024 / 1024).toFixed(1)} / {(downloadProgress.total / 1024 / 1024).toFixed(1)} MB</p>
                      </>
                    ) : (
                      <>
                        <p className="font-medium pulse">Separating Audio on your Device...</p>
                        <div className="w-full bg-white/10 h-2 rounded-full overflow-hidden">
                          <div 
                            className="bg-[#1e40af] h-full transition-all duration-300"
                            style={{ width: `${processingProgress * 100}%` }}
                          />
                        </div>
                        <p className="text-sm text-white/40">{(processingProgress * 100).toFixed(0)}% Complete</p>
                      </>
                    )}
                  </div>
                </div>
              )}
            </div>
          </div>
        )}

        {/* Error Handling */}
        {error && (
          <div className="mt-8 p-6 rounded-2xl bg-red-500/10 border border-red-500/20 text-red-200 flex items-start gap-4 animate-in fade-in slide-in-from-bottom-2">
            <AlertCircle className="w-6 h-6 shrink-0 text-red-500 mt-0.5" />
            <div>
              <h3 className="font-medium text-red-400 mb-1">Separation Failed</h3>
              <p className="text-sm opacity-80">{error}</p>
              <button 
                onClick={() => setError(null)}
                className="mt-4 text-xs font-semibold uppercase tracking-wider text-red-400 hover:text-red-300 transition-colors"
              >
                Dismiss
              </button>
            </div>
          </div>
        )}

        {/* Results */}
        {stems && (
          <div className="animate-in fade-in slide-in-from-bottom-8 duration-1000 space-y-12">
            
            <div className="flex items-center justify-between border-b border-white/10 pb-6">
              <div>
                <h2 className="text-xl font-medium tracking-tight">Separated Stems</h2>
                <p className="text-sm text-white/40 mt-1">{file?.name}</p>
              </div>
              <button 
                onClick={() => {
                  setStems(null);
                  setFile(null);
                }}
                className="text-xs uppercase tracking-wider font-semibold text-white/50 hover:text-white transition-colors px-4 py-2 rounded-full border border-white/10 hover:bg-white/5"
              >
                New File
              </button>
            </div>

            <div className="grid gap-4">
              {stemKeys.map((stemName, i) => (
                <StemPlayer 
                  key={stemName} 
                  name={stemName} 
                  url={stems[stemName]} 
                  delay={i * 100} 
                />
              ))}
            </div>

          </div>
        )}
      </main>
    </div>
  );
}

// Custom specialized audio player for stems
function StemPlayer({ name, url, delay }: { key?: React.Key; name: string; url: string; delay: number }) {
  const audioRef = useRef<HTMLAudioElement>(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [progress, setProgress] = useState(0);
  const [duration, setDuration] = useState(0);
  
  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return;

    const updateProgress = () => setProgress(audio.currentTime);
    const updateDuration = () => setDuration(audio.duration);
    const onEnded = () => setIsPlaying(false);

    audio.addEventListener('timeupdate', updateProgress);
    audio.addEventListener('loadedmetadata', updateDuration);
    audio.addEventListener('ended', onEnded);

    return () => {
      audio.removeEventListener('timeupdate', updateProgress);
      audio.removeEventListener('loadedmetadata', updateDuration);
      audio.removeEventListener('ended', onEnded);
    };
  }, []);

  const togglePlay = () => {
    if (audioRef.current) {
      if (isPlaying) {
        audioRef.current.pause();
      } else {
        audioRef.current.play();
      }
      setIsPlaying(!isPlaying);
    }
  };

  const handleSeek = (e: React.ChangeEvent<HTMLInputElement>) => {
    const newTime = parseFloat(e.target.value);
    if (audioRef.current) {
      audioRef.current.currentTime = newTime;
      setProgress(newTime);
    }
  };

  const formatTime = (time: number) => {
    if (isNaN(time)) return "0:00";
    const mins = Math.floor(time / 60);
    const secs = Math.floor(time % 60);
    return `${mins}:${secs.toString().padStart(2, '0')}`;
  };

  return (
    <div 
      className="p-4 md:p-6 rounded-2xl bg-[#151619] border border-white/5 flex flex-col gap-4 animate-in fade-in slide-in-from-bottom-4 shadow-2xl transition-all hover:border-white/10 hover:bg-[#1a1b1f]"
      style={{ animationFillMode: 'both', animationDelay: `${delay}ms` }}
    >
      <audio ref={audioRef} src={url} crossOrigin="anonymous" preload="metadata" />
      
      <div className="flex items-center justify-between">
        <h3 className="font-mono text-sm tracking-widest uppercase text-white/80">
          {name}
        </h3>
        <a 
          href={url} 
          download={`${name}.mp3`}
          target="_blank" rel="noopener noreferrer"
          className="text-white/40 hover:text-white transition-colors"
          title="Download stem"
        >
          <Download className="w-4 h-4" />
        </a>
      </div>

      <div className="flex items-center gap-4">
        <button 
          onClick={togglePlay}
          className="w-12 h-12 flex-shrink-0 flex items-center justify-center rounded-full bg-white/5 hover:bg-white/10 border border-white/10 transition-all group"
        >
          {isPlaying ? (
            <Pause className="w-5 h-5 text-white" />
          ) : (
            <Play className="w-5 h-5 text-white ml-1" />
          )}
        </button>

        <div className="flex-1 flex items-center gap-3">
          <span className="font-mono text-xs text-white/40 w-10 text-right">{formatTime(progress)}</span>
          
          <div className="relative flex-1 h-12 flex items-center group">
            {/* Custom Range Slider Track */}
            <div className="absolute left-0 right-0 h-1 bg-white/10 rounded-full overflow-hidden">
               <div 
                 className="absolute left-0 top-0 bottom-0 bg-[#F27D26]" 
                 style={{ width: `${duration ? (progress / duration) * 100 : 0}%` }}
               />
            </div>
            {/* Input Overlay */}
            <input 
              type="range" 
              min="0" 
              max={duration || 100} 
              value={progress || 0} 
              onChange={handleSeek}
              className="absolute inset-0 w-full opacity-0 cursor-pointer"
            />
          </div>

          <span className="font-mono text-xs text-white/40 w-10">{formatTime(duration)}</span>
        </div>
      </div>
    </div>
  );
}
