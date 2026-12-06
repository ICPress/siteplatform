using System.Net;
using System.Net.Sockets;
using Microsoft.Extensions.Caching.Memory;
using Platform.Instruments;

namespace siteplatform.Services;

public sealed record GuestRequestAccess(string Ticket, bool IsCrawler);

public sealed class GuestAccessService(ServerSettings settings) : IDisposable
{
    private readonly MemoryCache cache = new(new MemoryCacheOptions { SizeLimit = 4096 });
    // A user-agent is only a hint to perform DNS verification, never evidence of identity.
    private static string[] CrawlerDomains(string ua) =>
        ua.Contains("Googlebot", StringComparison.OrdinalIgnoreCase) ? ["googlebot.com"] :
        ua.Contains("bingbot", StringComparison.OrdinalIgnoreCase) ? ["search.msn.com"] :
        ua.Contains("Applebot", StringComparison.OrdinalIgnoreCase) ? ["applebot.apple.com"] :
        ua.Contains("YandexBot", StringComparison.OrdinalIgnoreCase) ? ["yandex.ru", "yandex.net", "yandex.com"] : [];

    public static bool HostMatches(string host, IEnumerable<string> domains) => domains.Any(domain =>
        host.TrimEnd('.').EndsWith("." + domain, StringComparison.OrdinalIgnoreCase));

    public async Task<GuestRequestAccess?> GetAsync(HttpContext context)
    {
        if (!GuestAccessTicket.Configured(settings.GuestAccessSecret) || context.Connection.RemoteIpAddress is not { } address)
            return null;
        var ip = GuestAccessTicket.Normalize(address);
        var domains = CrawlerDomains(context.Request.Headers.UserAgent.ToString());
        var crawler = domains.Length > 0 && await VerifyCrawlerAsync(ip, domains, context.RequestAborted);
        return new(GuestAccessTicket.Issue(settings.GuestAccessSecret, ip, crawler, DateTimeOffset.UtcNow), crawler);
    }

    private async Task<bool> VerifyCrawlerAsync(IPAddress ip, string[] domains, CancellationToken cancellationToken)
    {
        var key = ip.ToString() + "|" + domains[0];
        if (cache.TryGetValue(key, out bool cached)) return cached;
        var verified = false;
        using var timeout = CancellationTokenSource.CreateLinkedTokenSource(cancellationToken);
        timeout.CancelAfter(TimeSpan.FromSeconds(2));
        try
        {
            var reverse = await Dns.GetHostEntryAsync(ip).WaitAsync(timeout.Token);
            if (HostMatches(reverse.HostName, domains))
            {
                var forward = await Dns.GetHostAddressesAsync(reverse.HostName, timeout.Token);
                verified = forward.Any(x => GuestAccessTicket.Normalize(x).Equals(ip));
            }
        }
        catch (Exception ex) when (ex is SocketException or OperationCanceledException or ArgumentException) { }
        cache.Set(key, verified, new MemoryCacheEntryOptions { Size = 1,
            AbsoluteExpirationRelativeToNow = verified ? TimeSpan.FromMinutes(30) : TimeSpan.FromMinutes(2) });
        return verified;
    }
    public void Dispose() => cache.Dispose();
}
