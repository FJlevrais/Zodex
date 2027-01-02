// Zodex Desktop full-app installer engine (native C#).
// Extracts the embedded Zodex-Desktop zip and creates Windows shortcuts.
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.IO.Compression;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Text;
using System.Windows.Forms;

namespace ZodexSetup
{
    internal static class SetupEngine
    {
        public const string Version = "2.3.4";

        // csc targets .NET Framework 4.x's legacy path defaults unless these
        // switches are set before System.IO first caches its path policy.
        internal static void InitializePathHandling()
        {
            AppContext.SetSwitch("Switch.System.IO.UseLegacyPathHandling", false);
            AppContext.SetSwitch("Switch.System.IO.BlockLongPaths", false);
        }

        // Keep canonical DOS/UNC paths for all security comparisons. Only use
        // extended paths at filesystem boundaries, after containment checks.
        // This also works without changing the machine's LongPathsEnabled policy.
        private static string IOPath(string path)
        {
            if (string.IsNullOrEmpty(path)) return path;
            if (path.StartsWith("\\\\", StringComparison.Ordinal))
                return "\\\\?\\UNC\\" + path.Substring(2);
            return "\\\\?\\" + path;
        }

        internal static string InstallPath(string target)
        {
            InitializePathHandling();
            if (string.IsNullOrEmpty(target) || target.Trim().Length == 0) throw new Exception("Choose an install folder");
            string raw = target.Trim().Trim('"').Replace('/', '\\');
            if (IsDevicePath(raw))
                throw new Exception("Choose a normal drive or network folder, not a device path.");
            string full = Path.GetFullPath(raw);
            // Modern GetFullPath can itself turn a DOS device name (e.g. NUL)
            // into a device namespace. Never let that spelling reach IOPath.
            if (IsDevicePath(full))
                throw new Exception("Choose a normal drive or network folder, not a device path.");
            CheckPathComponents(full);
            return full;
        }

        private static bool IsDevicePath(string path)
        {
            return path.StartsWith("\\\\?\\", StringComparison.Ordinal)
                || path.StartsWith("\\\\.\\", StringComparison.Ordinal)
                || path.StartsWith("\\??\\", StringComparison.Ordinal);
        }

        private static void CheckPathComponents(string path)
        {
            foreach (string part in path.Split('\\'))
            {
                if (part.EndsWith(".", StringComparison.Ordinal) || part.EndsWith(" ", StringComparison.Ordinal))
                    throw new Exception("Folder and file names must not end with a dot or space.");
                string device = part.Split('.')[0].ToUpperInvariant();
                if (device == "CON" || device == "PRN" || device == "AUX" || device == "NUL"
                    || (device.Length == 4 && (device.StartsWith("COM") || device.StartsWith("LPT"))
                        && "123456789\u00b9\u00b2\u00b3".IndexOf(device[3]) >= 0))
                    throw new Exception("Folder and file names must not use reserved Windows device names.");
            }
        }

        public static void Install(string target, Action<string> log, Action<int> progress, bool desktopShortcut)
        {
            InitializePathHandling();
            if (log == null) log = delegate(string m) { };
            if (progress == null) progress = delegate(int p) { };
            using (Stream payload = Assembly.GetExecutingAssembly().GetManifestResourceStream("Zodex.app.zip"))
                InstallFiles(target, payload, log, progress);

            string dest = InstallPath(target);
            string exe = Path.Combine(dest, "Codex.exe");
            try
            {
                string startMenu = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.Programs), "Zodex Desktop.lnk");
                CreateShortcut(startMenu, exe, dest, Path.Combine(dest, "resources", "codex-tray.ico"), "Zodex Desktop");
                log("Created Start Menu shortcut");
            }
            catch (Exception ex) { log("Note: Start Menu shortcut skipped: " + ex.Message); }

            if (desktopShortcut)
            {
                try
                {
                    CreateDesktopShortcut(dest);
                    log("Created desktop shortcut");
                }
                catch (Exception ex) { log("Note: desktop shortcut skipped: " + ex.Message); }
            }
            progress(100);
            log("Zodex Desktop v" + Version + " installed successfully.");
        }

        // Separate from shortcut creation so synthetic payloads can exercise the
        // real file transaction without touching the user's shell or profile.
        internal static void InstallFiles(string target, Stream payload, Action<string> log, Action<int> progress)
        {
            InitializePathHandling();
            if (log == null) log = delegate(string m) { };
            if (progress == null) progress = delegate(int p) { };
            string dest = InstallPath(target);
            if (dest.TrimEnd('\\', '/') == Path.GetPathRoot(dest).TrimEnd('\\', '/'))
                throw new Exception("Choose a folder on a drive, not the drive root");
            string[] protectedRoots = {
                Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData), "Zodex"),
                Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.UserProfile), ".zodex")
            };
            CheckProfilePath(dest, protectedRoots);
            CheckReparsePoints(dest);
            CheckNotRunning(dest);
            if (payload == null) throw new Exception("Embedded application payload missing from installer");

            // Use an existing ancestor on the target volume: all publication and
            // backup moves are same-volume renames, never overwrite-in-place copies.
            string parent = Path.GetDirectoryName(dest.TrimEnd('\\', '/'));
            while (!Directory.Exists(IOPath(parent)))
            {
                if (string.IsNullOrEmpty(parent)) throw new IOException("No accessible installation drive or share");
                parent = Path.GetDirectoryName(parent);
            }
            string work = Path.Combine(parent, ".zodex-setup-" + Guid.NewGuid().ToString("N"));
            string staged = Path.Combine(work, "new");
            string backup = Path.Combine(work, "previous");
            bool keepWork = false;
            List<InstallChange> journal = new List<InstallChange>();
            List<string> createdDirectories = new List<string>();
            log("Installing Zodex Desktop v" + Version + " to " + dest);
            try
            {
                Directory.CreateDirectory(IOPath(staged));
                log("Extracting and checking application files before changing the installation...");
                List<string> files = new List<string>();
                List<string> directories = new List<string>();
                using (ZipArchive zip = new ZipArchive(payload, ZipArchiveMode.Read))
                {
                    int total = zip.Entries.Count;
                    int done = 0;
                    foreach (ZipArchiveEntry e in zip.Entries)
                    {
                        string name = e.FullName.Replace('\\', '/');
                        if (name.StartsWith("/", StringComparison.Ordinal) || name.IndexOf(':') >= 0)
                            throw new Exception("Invalid package path");
                        int slash = name.IndexOf('/');
                        string rel = slash >= 0 ? name.Substring(slash + 1) : name;
                        if (rel.Length > 0)
                        {
                            rel = rel.Replace('/', Path.DirectorySeparatorChar);
                            string full = PackagePath(staged, rel);
                            string targetPath = PackagePath(dest, rel);
                            CheckProfilePath(targetPath, protectedRoots);
                            CheckReparsePoints(targetPath);
                            // Extended-length I/O does not resolve dot segments.
                            // Reuse the validated canonical spelling for moves and backups.
                            string canonicalRelative = full.Substring(staged.Length + 1);
                            if (e.Name.Length == 0 || rel.EndsWith(Path.DirectorySeparatorChar.ToString()))
                            {
                                Directory.CreateDirectory(IOPath(full));
                                directories.Add(canonicalRelative.TrimEnd(Path.DirectorySeparatorChar));
                            }
                            else
                            {
                                Directory.CreateDirectory(IOPath(Path.GetDirectoryName(full)));
                                using (Stream es = e.Open())
                                using (FileStream fs = new FileStream(IOPath(full), FileMode.CreateNew, FileAccess.Write, FileShare.None, 65536))
                                {
                                    byte[] buf = new byte[65536];
                                    int r;
                                    while ((r = es.Read(buf, 0, buf.Length)) > 0) fs.Write(buf, 0, r);
                                    if (fs.Length != e.Length) throw new Exception("Incomplete package entry: " + rel);
                                }
                                files.Add(canonicalRelative);
                            }
                        }
                        done++;
                        if (done % 40 == 0 || done == total) progress((int)((long)done * 70L / total));
                        if (done % 1000 == 0) log("Extracted " + done + " / " + total + " items...");
                    }
                }
                foreach (string required in new string[] {
                    "Codex.exe", "resources/app.asar", "resources/openai-cli/bin/codex.exe",
                    "resources/jailbreaks/ojb/GPT6LUNASOFT.txt"
                })
                {
                    string full = Path.Combine(staged, required.Replace('/', Path.DirectorySeparatorChar));
                    if (!File.Exists(IOPath(full)) || new FileInfo(IOPath(full)).Length == 0)
                        throw new Exception("Install failed: payload missing or empty: " + required);
                }

                // Staging can take time. Check again immediately before any target
                // directory creation or file replacement; never terminate processes.
                log("Publishing checked application files...");
                CheckNotRunning(dest);
                foreach (string rel in directories)
                {
                    string full = PackagePath(dest, rel);
                    CheckReparsePoints(full);
                    EnsureDirectory(full, createdDirectories);
                }
                foreach (string rel in files)
                {
                    string full = PackagePath(dest, rel);
                    CheckReparsePoints(full);
                    EnsureDirectory(Path.GetDirectoryName(full), createdDirectories);
                    InstallChange change = new InstallChange { Target = full, Previous = Path.Combine(backup, rel) };
                    journal.Add(change);
                    if (File.Exists(IOPath(full)))
                    {
                        Directory.CreateDirectory(IOPath(Path.GetDirectoryName(change.Previous)));
                        File.Move(IOPath(full), IOPath(change.Previous));
                        change.Saved = true;
                    }
                    File.Move(IOPath(Path.Combine(staged, rel)), IOPath(full));
                    change.Published = true;
                    progress(70 + (int)((long)journal.Count * 29L / files.Count));
                }
            }
            catch (Exception ex)
            {
                List<string> failures = new List<string>();
                for (int i = journal.Count - 1; i >= 0; i--)
                {
                    InstallChange change = journal[i];
                    try
                    {
                        if (change.Published) File.Delete(IOPath(change.Target));
                        if (change.Saved) File.Move(IOPath(change.Previous), IOPath(change.Target));
                    }
                    catch (Exception error) { failures.Add(change.Target + ": " + error.Message); }
                }
                for (int i = createdDirectories.Count - 1; i >= 0; i--)
                {
                    try { Directory.Delete(IOPath(createdDirectories[i]), false); }
                    catch { } // Never delete unknown files or non-empty directories.
                }
                keepWork = failures.Count > 0;
                if (keepWork)
                    throw new Exception("Installation failed: " + ex.Message + ". Some files could not be restored. Keep recovery files at "
                        + backup + ". " + string.Join("; ", failures.ToArray()), ex);
                throw new Exception("Installation failed; previous files preserved/restored. " + ex.Message, ex);
            }
            finally
            {
                if (!keepWork)
                {
                    try
                    {
                        for (int attempt = 0; ; attempt++)
                        {
                            try { if (Directory.Exists(IOPath(work))) Directory.Delete(IOPath(work), true); break; }
                            catch (IOException) { if (attempt == 4) throw; System.Threading.Thread.Sleep(100 * (attempt + 1)); }
                        }
                    }
                    catch (Exception error) { try { log("Note: temporary setup files remain at " + work + ": " + error.Message); } catch { } }
                }
            }
        }

        private sealed class InstallChange
        {
            public string Target, Previous;
            public bool Saved, Published;
        }

        private static string PackagePath(string root, string relative)
        {
            string full = Path.GetFullPath(Path.Combine(root, relative));
            if (!full.StartsWith(root.TrimEnd('\\', '/') + Path.DirectorySeparatorChar, StringComparison.OrdinalIgnoreCase))
                throw new Exception("Invalid package path");
            CheckPathComponents(full);
            return full;
        }

        private static void CheckProfilePath(string path, string[] protectedRoots)
        {
            foreach (string folder in protectedRoots)
                if (path.Equals(folder, StringComparison.OrdinalIgnoreCase)
                    || path.StartsWith(folder + Path.DirectorySeparatorChar, StringComparison.OrdinalIgnoreCase))
                    throw new Exception("Choose an installation folder outside your Zodex profile.");
        }

        private static void CheckReparsePoints(string path)
        {
            for (string current = path; !string.IsNullOrEmpty(current); current = Path.GetDirectoryName(current))
                if ((Directory.Exists(IOPath(current)) || File.Exists(IOPath(current)))
                    && (File.GetAttributes(IOPath(current)) & FileAttributes.ReparsePoint) != 0)
                    throw new Exception("Setup cannot install through a symbolic link or junction: " + current);
        }

        private static void EnsureDirectory(string path, List<string> created)
        {
            if (Directory.Exists(IOPath(path))) return;
            if (string.IsNullOrEmpty(path)) throw new IOException("No accessible installation directory");
            EnsureDirectory(Path.GetDirectoryName(path), created);
            Directory.CreateDirectory(IOPath(path));
            created.Add(path);
        }

        private static void CheckNotRunning(string target)
        {
            string prefix = target.TrimEnd('\\', '/') + Path.DirectorySeparatorChar;
            foreach (string name in new string[] { "Codex", "Zodex" })
                foreach (Process process in Process.GetProcessesByName(name))
                    using (process)
                    {
                        string image;
                        try { image = process.MainModule.FileName; }
                        catch
                        {
                            if (process.HasExited) continue;
                            throw new Exception("Cannot verify a running " + name + " process. Close Zodex/Codex and its tasks before installing.");
                        }
                        // Windows may report an extended spelling for an image
                        // launched via a long path. Compare the same DOS/UNC form.
                        if (image.StartsWith("\\\\?\\UNC\\", StringComparison.OrdinalIgnoreCase))
                            image = "\\\\" + image.Substring(8);
                        else if (image.StartsWith("\\\\?\\", StringComparison.Ordinal))
                            image = image.Substring(4);
                        if (Path.GetFullPath(image).StartsWith(prefix, StringComparison.OrdinalIgnoreCase))
                            throw new Exception("Zodex/Codex is running from this installation. Close it and its tasks before installing.");
                    }
        }

        public static void CreateDesktopShortcut(string target)
        {
            string dest = InstallPath(target);
            string exe = Path.Combine(dest, "Codex.exe");
            string desktop = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory), "Zodex Desktop.lnk");
            CreateShortcut(desktop, exe, dest, Path.Combine(dest, "resources", "codex-tray.ico"), "Zodex Desktop");
        }

        internal static ProcessStartInfo ApplicationStartInfo(string target)
        {
            string dest = InstallPath(target);
            string exe = Path.Combine(dest, "Codex.exe");
            if (!File.Exists(IOPath(exe))) throw new FileNotFoundException("Installed application not found", exe);
            return new ProcessStartInfo(LaunchPath(exe)) { UseShellExecute = false, WorkingDirectory = LaunchPath(dest) };
        }

        // Process creation has stricter path limits than filesystem I/O. Keep
        // ordinary paths for normal installs; use existing short aliases only
        // when needed, without changing the application's working directory.
        private static string LaunchPath(string path)
        {
            if (path.Length < 260) return path;
            StringBuilder buffer = new StringBuilder(32768);
            uint length = GetShortPathName(IOPath(path), buffer, (uint)buffer.Capacity);
            if (length > 0 && length < buffer.Capacity)
            {
                string result = buffer.ToString();
                if (result.StartsWith("\\\\?\\UNC\\", StringComparison.OrdinalIgnoreCase)) result = "\\\\" + result.Substring(8);
                else if (result.StartsWith("\\\\?\\", StringComparison.Ordinal)) result = result.Substring(4);
                if (result.Length < 260) return result;
            }
            throw new Exception("Automatic launch is unavailable for this installation path. Choose a shorter installation folder.");
        }

        [DllImport("kernel32.dll", EntryPoint = "GetShortPathNameW", CharSet = CharSet.Unicode, SetLastError = true)]
        private static extern uint GetShortPathName(string longPath, StringBuilder shortPath, uint capacity);

        private static void CreateShortcut(string lnkPath, string targetPath, string workDir, string iconPath, string desc)
        {
            Type shellType = Type.GetTypeFromProgID("WScript.Shell");
            if (shellType == null) throw new Exception("WScript.Shell unavailable");
            object shell = Activator.CreateInstance(shellType);
            try
            {
                object shortcut = shellType.InvokeMember("CreateShortcut", BindingFlags.InvokeMethod, null, shell, new object[] { lnkPath });
                Type scType = shortcut.GetType();
                scType.InvokeMember("TargetPath", BindingFlags.SetProperty, null, shortcut, new object[] { targetPath });
                scType.InvokeMember("WorkingDirectory", BindingFlags.SetProperty, null, shortcut, new object[] { workDir });
                scType.InvokeMember("IconLocation", BindingFlags.SetProperty, null, shortcut, new object[] { iconPath + ",0" });
                scType.InvokeMember("Description", BindingFlags.SetProperty, null, shortcut, new object[] { desc });
                scType.InvokeMember("Save", BindingFlags.InvokeMethod, null, shortcut, null);
                if (Marshal.IsComObject(shortcut)) Marshal.FinalReleaseComObject(shortcut);
            }
            finally
            {
                if (Marshal.IsComObject(shell)) Marshal.FinalReleaseComObject(shell);
            }
        }
    }
}
