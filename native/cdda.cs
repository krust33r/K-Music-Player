// K Music Player: minimal audio CD access for playback (ripping goes through cyanrip).
// Built with the C# compiler that ships with Windows (.NET Framework 4): see scripts/build-vendor.js.
//
//   cdda drives              JSON list of optical drives: [{"drive":"E:","ready":true,"label":"Audio CD"}]
//   cdda toc E:              JSON table of contents: {"first":1,"last":10,"tracks":[{"n":1,"lba":0,"audio":true}…],"leadout":151032}
//   cdda read E: LBA COUNT   raw CD audio (16-bit little-endian stereo PCM, 2352 bytes per sector) on stdout
//   cdda eject E:            opens the tray
using System;
using System.IO;
using System.Text;
using System.Runtime.InteropServices;
using Microsoft.Win32.SafeHandles;

static class Cdda {
  [DllImport("kernel32.dll", SetLastError = true, CharSet = CharSet.Unicode)]
  static extern SafeFileHandle CreateFile(string name, uint access, uint share, IntPtr security, uint disposition, uint flags, IntPtr template);
  [DllImport("kernel32.dll", SetLastError = true)]
  static extern bool DeviceIoControl(SafeFileHandle h, uint code, byte[] inBuf, int inSize, byte[] outBuf, int outSize, out int returned, IntPtr overlapped);

  const uint GENERIC_READ = 0x80000000, SHARE_RW = 3, OPEN_EXISTING = 3;
  const uint IOCTL_CDROM_READ_TOC = 0x24000, IOCTL_CDROM_RAW_READ = 0x2403E, IOCTL_STORAGE_EJECT_MEDIA = 0x2D4808;
  const int SECTOR = 2352, CHUNK = 20; // 20 sectors per request stays under the usual 64 KB transfer limit

  static SafeFileHandle Open(string drive) {
    var h = CreateFile(@"\\.\" + drive.TrimEnd('\\'), GENERIC_READ, SHARE_RW, IntPtr.Zero, OPEN_EXISTING, 0, IntPtr.Zero);
    if (h.IsInvalid) throw new IOException("cannot open " + drive + " (error " + Marshal.GetLastWin32Error() + ")");
    return h;
  }

  static string Esc(string s) {
    var b = new StringBuilder();
    foreach (char c in s ?? "") {
      if (c == '"' || c == '\\') b.Append('\\').Append(c);
      else if (c < 32) b.AppendFormat("\\u{0:x4}", (int)c);
      else b.Append(c);
    }
    return b.ToString();
  }

  static void Drives() {
    var parts = new StringBuilder("[");
    foreach (var d in DriveInfo.GetDrives()) {
      if (d.DriveType != DriveType.CDRom) continue;
      bool ready = false; string label = "";
      try { ready = d.IsReady; if (ready) label = d.VolumeLabel; } catch { }
      if (parts.Length > 1) parts.Append(',');
      parts.AppendFormat("{{\"drive\":\"{0}\",\"ready\":{1},\"label\":\"{2}\"}}", d.Name.TrimEnd('\\'), ready ? "true" : "false", Esc(label));
    }
    Console.Out.Write(parts.Append("]").ToString());
  }

  static void Toc(string drive) {
    using (var h = Open(drive)) {
      var buf = new byte[804];
      int got;
      if (!DeviceIoControl(h, IOCTL_CDROM_READ_TOC, null, 0, buf, buf.Length, out got, IntPtr.Zero))
        throw new IOException("no disc (error " + Marshal.GetLastWin32Error() + ")");
      int first = buf[2], last = buf[3];
      var sb = new StringBuilder();
      sb.AppendFormat("{{\"first\":{0},\"last\":{1},\"tracks\":[", first, last);
      int leadout = 0;
      for (int i = 0; i <= last - first + 1; i++) {
        int o = 4 + i * 8;
        int control = buf[o + 1] & 0x0F, number = buf[o + 2];
        int lba = (buf[o + 5] * 60 + buf[o + 6]) * 75 + buf[o + 7] - 150; // MSF address
        if (number == 0xAA) { leadout = lba; continue; }
        if (i > 0) sb.Append(',');
        sb.AppendFormat("{{\"n\":{0},\"lba\":{1},\"audio\":{2}}}", number, lba, (control & 4) == 0 ? "true" : "false");
      }
      sb.AppendFormat("],\"leadout\":{0}}}", leadout);
      Console.Out.Write(sb.ToString());
    }
  }

  // one raw read request; false when the drive reports an error
  static bool RawRead(SafeFileHandle h, long lba, int count, byte[] outBuf) {
    var info = new byte[16];
    BitConverter.GetBytes(lba * 2048).CopyTo(info, 0); // DiskOffset is expressed in 2048-byte sectors
    BitConverter.GetBytes(count).CopyTo(info, 8);
    BitConverter.GetBytes(2).CopyTo(info, 12);         // TrackMode = CDDA
    int got;
    return DeviceIoControl(h, IOCTL_CDROM_RAW_READ, info, 16, outBuf, count * SECTOR, out got, IntPtr.Zero);
  }

  static void Read(string drive, long lba, long count) {
    using (var h = Open(drive))
    using (var stdout = Console.OpenStandardOutput()) {
      var buf = new byte[CHUNK * SECTOR];
      var one = new byte[SECTOR];
      while (count > 0) {
        int n = (int)Math.Min(CHUNK, count);
        bool ok = false;
        for (int attempt = 0; attempt < 3 && !ok; attempt++) ok = RawRead(h, lba, n, buf);
        if (ok) stdout.Write(buf, 0, n * SECTOR);
        else {
          // a scratch: sector by sector, silence for the ones that cannot be read (playback goes on)
          for (int i = 0; i < n; i++) {
            bool good = false;
            for (int attempt = 0; attempt < 3 && !good; attempt++) good = RawRead(h, lba + i, 1, one);
            if (!good) Array.Clear(one, 0, SECTOR);
            stdout.Write(one, 0, SECTOR);
          }
        }
        lba += n; count -= n;
      }
      stdout.Flush();
    }
  }

  static void Eject(string drive) {
    using (var h = Open(drive)) {
      int got;
      if (!DeviceIoControl(h, IOCTL_STORAGE_EJECT_MEDIA, null, 0, null, 0, out got, IntPtr.Zero))
        throw new IOException("eject failed (error " + Marshal.GetLastWin32Error() + ")");
    }
  }

  static int Main(string[] args) {
    try {
      string cmd = args.Length > 0 ? args[0] : "";
      if (cmd == "drives") Drives();
      else if (cmd == "toc" && args.Length > 1) Toc(args[1]);
      else if (cmd == "read" && args.Length > 3) Read(args[1], long.Parse(args[2]), long.Parse(args[3]));
      else if (cmd == "eject" && args.Length > 1) Eject(args[1]);
      else { Console.Error.WriteLine("usage: cdda drives | toc E: | read E: LBA COUNT | eject E:"); return 2; }
      return 0;
    } catch (IOException e) {
      // a closed stdout means the reader stopped listening (seek, next track): normal end
      if (e.Message.StartsWith("cannot") || e.Message.StartsWith("no disc") || e.Message.StartsWith("eject")) { Console.Error.WriteLine(e.Message); return 1; }
      return 0;
    } catch (Exception e) {
      Console.Error.WriteLine(e.Message); return 1;
    }
  }
}
