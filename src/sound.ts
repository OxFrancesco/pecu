import { LONGEST_TALK } from "../shared/dictation.ts"

/** What went wrong with a microphone. */
export type NoSound = "refused" | "noMic" | "failed"

export interface Recording {
  /** How loud it is right now, 0 to 1: -50 dB and quieter is 0, -10 dB and louder is 1. */
  readonly level: () => number
  /** Ends it, and gives what was said as Ogg or WAV. Null when it was silent. */
  readonly finish: () => Promise<ArrayBuffer | null>
  /** Drops it. The microphone is free again. */
  readonly stop: () => void
}

export const canRecord = () => "MediaRecorder" in globalThis && "AudioContext" in globalThis && navigator.mediaDevices?.getUserMedia !== undefined

/** Opens the microphone. Call it from the tap itself: Safari keeps sound that is set up later silent. */
export const record = async (): Promise<Recording | NoSound> => {
  const context = new AudioContext()
  void context.resume().catch(() => undefined)
  let stream: MediaStream
  try {
    stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } })
  } catch (error) {
    void context.close()
    return error instanceof Error && (error.name === "NotFoundError" || error.name === "OverconstrainedError") ? "noMic" : "refused"
  }
  let open = true
  const close = () => {
    if (!open) return
    open = false
    for (const track of stream.getTracks()) track.stop()
    void context.close()
  }
  const samples = new Float32Array(1024)
  const parts: Array<Blob> = []
  let listener: AnalyserNode
  let recorder: MediaRecorder
  let ended: Promise<unknown>
  try {
    listener = context.createAnalyser()
    listener.fftSize = samples.length
    context.createMediaStreamSource(stream).connect(listener)
    void context.resume().catch(() => undefined)
    recorder = new MediaRecorder(stream)
    ended = new Promise((resolve) => { recorder.onstop = recorder.onerror = resolve })
    recorder.ondataavailable = ({ data }) => { if (data.size > 0) parts.push(data) }
    recorder.start()
  } catch {
    close()
    return "failed"
  }
  const end = () => { if (recorder.state !== "inactive") recorder.stop() }
  return {
    stop: () => {
      end()
      close()
    },
    level: () => {
      if (!open) return 0
      listener.getFloatTimeDomainData(samples)
      let sum = 0
      for (const sample of samples) sum += sample * sample
      return Math.min(1, Math.max(0, (10 * Math.log10(sum / samples.length + 1e-12) + 50) / 40))
    },
    finish: async () => {
      end()
      // The microphone stays open until the last of it is here: Safari loses the end otherwise.
      await Promise.race([ended, new Promise((resolve) => setTimeout(resolve, 3000))])
      close()
      return parts.length === 0 ? null : pack(new Blob(parts, { type: recorder.mimeType }))
    }
  }
}

const pack = async (recorded: Blob): Promise<ArrayBuffer | null> => {
  const context = new AudioContext()
  const sound = await context.decodeAudioData(await recorded.arrayBuffer()).finally(() => void context.close())
  const at = async (rate: number) => {
    const offline = new OfflineAudioContext(1, Math.max(1, Math.ceil(Math.min(sound.duration, LONGEST_TALK + 1) * rate)), rate)
    const source = offline.createBufferSource()
    source.buffer = sound
    source.connect(offline.destination)
    source.start()
    return (await offline.startRendering()).getChannelData(0)
  }
  const full = await at(RATE)
  // Nobody spoke. A model given silence makes something up.
  if (!full.some((sample) => Math.abs(sample) > 0.006)) return null
  return await opus(full).catch(() => null) ?? wav(await at(16_000), 16_000)
}

const RATE = 48_000

/** Opus in an Ogg file, a tenth of the size of a WAV. Null where the browser can't make it. */
const opus = async (samples: Float32Array<ArrayBuffer>): Promise<ArrayBuffer | null> => {
  const config = { codec: "opus", sampleRate: RATE, numberOfChannels: 1, bitrate: 28_000 }
  if (!("AudioEncoder" in globalThis) || (await AudioEncoder.isConfigSupported(config)).supported !== true) return null
  const packets: Array<{ readonly data: Uint8Array; readonly length: number }> = []
  let head: Uint8Array | null = null
  let wrong = false
  const encoder = new AudioEncoder({
    output: (chunk, about) => {
      const data = new Uint8Array(chunk.byteLength)
      chunk.copyTo(data)
      packets.push({ data, length: Math.round((chunk.duration || 20_000) * RATE / 1e6) })
      const given = about?.decoderConfig?.description
      if (given !== undefined) head = ArrayBuffer.isView(given) ? new Uint8Array(given.buffer, given.byteOffset, given.byteLength).slice() : new Uint8Array(given).slice()
    },
    error: () => { wrong = true }
  })
  encoder.configure(config)
  for (let from = 0; from < samples.length; from += RATE) {
    const data = samples.slice(from, from + RATE)
    const piece = new AudioData({ format: "f32-planar", sampleRate: RATE, numberOfFrames: data.length, numberOfChannels: 1, timestamp: Math.round(from / RATE * 1e6), data })
    encoder.encode(piece)
    piece.close()
  }
  await encoder.flush()
  encoder.close()
  return wrong || packets.length === 0 ? null : ogg(head !== null && new TextDecoder().decode((head as Uint8Array).subarray(0, 8)) === "OpusHead" && (head as Uint8Array).length >= 19 ? head : opusHead(), packets)
}

const letters = (text: string) => new TextEncoder().encode(text)
const opusHead = () => {
  const head = new Uint8Array(19)
  head.set(letters("OpusHead"))
  head[8] = 1
  head[9] = 1
  const view = new DataView(head.buffer)
  view.setUint16(10, 312, true)
  view.setUint32(12, RATE, true)
  return head
}

const CHECKS = Uint32Array.from({ length: 256 }, (_, at) => {
  let value = at << 24
  for (let bit = 0; bit < 8; bit++) value = value & 0x80000000 ? (value << 1) ^ 0x04c11db7 : value << 1
  return value >>> 0
})

const ogg = (head: Uint8Array, packets: ReadonlyArray<{ readonly data: Uint8Array; readonly length: number }>): ArrayBuffer => {
  const pages: Array<Uint8Array> = []
  /** `kind`: 2 for the first page, 4 for the last. `passed`: samples up to the end of the page. */
  const page = (kind: number, passed: number, held: ReadonlyArray<Uint8Array>) => {
    const sizes = held.flatMap(({ length }) => [...Array.from({ length: Math.floor(length / 255) }, () => 255), length % 255])
    const whole = new Uint8Array(27 + sizes.length + held.reduce((sum, { length }) => sum + length, 0))
    const view = new DataView(whole.buffer)
    whole.set(letters("OggS"))
    whole[5] = kind
    view.setBigUint64(6, BigInt(passed), true)
    view.setUint32(14, 1, true)
    view.setUint32(18, pages.length, true)
    whole[26] = sizes.length
    whole.set(sizes, 27)
    let at = 27 + sizes.length
    for (const packet of held) {
      whole.set(packet, at)
      at += packet.length
    }
    let check = 0
    for (const byte of whole) check = ((check << 8) ^ CHECKS[(check >>> 24) ^ byte]!) >>> 0
    view.setUint32(22, check, true)
    pages.push(whole)
  }
  page(2, 0, [head])
  const tags = new Uint8Array(20)
  tags.set(letters("OpusTags"))
  tags[8] = 4
  tags.set(letters("pecu"), 12)
  page(0, 0, [tags])
  // About a second on each page, which has room for 255 parts of 255 bytes.
  let passed = 0
  for (let from = 0; from < packets.length;) {
    const held: Array<Uint8Array> = []
    for (let parts = 0; from < packets.length && held.length < 50; from++) {
      const { data, length } = packets[from]!
      parts += Math.floor(data.length / 255) + 1
      if (parts > 255 && held.length > 0) break
      held.push(data)
      passed += length
    }
    page(from >= packets.length ? 4 : 0, passed, held)
  }
  const whole = new Uint8Array(pages.reduce((sum, { length }) => sum + length, 0))
  let at = 0
  for (const one of pages) {
    whole.set(one, at)
    at += one.length
  }
  return whole.buffer
}

const wav = (samples: Float32Array, rate: number): ArrayBuffer => {
  const view = new DataView(new ArrayBuffer(44 + samples.length * 2))
  const text = (at: number, value: string) => letters(value).forEach((byte, n) => view.setUint8(at + n, byte))
  text(0, "RIFF")
  view.setUint32(4, 36 + samples.length * 2, true)
  text(8, "WAVEfmt ")
  view.setUint32(16, 16, true)
  view.setUint16(20, 1, true)
  view.setUint16(22, 1, true)
  view.setUint32(24, rate, true)
  view.setUint32(28, rate * 2, true)
  view.setUint16(32, 2, true)
  view.setUint16(34, 16, true)
  text(36, "data")
  view.setUint32(40, samples.length * 2, true)
  samples.forEach((sample, n) => view.setInt16(44 + n * 2, Math.max(-1, Math.min(1, sample)) * 0x7fff, true))
  return view.buffer
}
