using System.Diagnostics;
using SurfaceLoom.WindowsHost.Protocol;

namespace SurfaceLoom.WindowsHost.Automation;

internal static class UiaPollingSearch
{
    public static IReadOnlyList<T> FindAllUntilAvailable<T>(
        Func<IReadOnlyList<T>> query,
        WaitOptions wait)
    {
        var clock = Stopwatch.StartNew();
        while (true)
        {
            var matches = query();
            if (matches.Count > 0)
            {
                return matches;
            }

            var elapsed = clock.ElapsedMilliseconds;
            if (elapsed >= wait.TimeoutMs)
            {
                return Array.Empty<T>();
            }

            var remainingMs = (int)Math.Min(wait.PollIntervalMs, Math.Max(1L, wait.TimeoutMs - elapsed));
            Thread.Sleep(remainingMs);
        }
    }
}
