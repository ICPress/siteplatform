using System.Globalization;
using System.Text;
using System.Text.Json;
using System.Xml.Linq;
using Microsoft.AspNetCore.Mvc;
using Microsoft.Extensions.Caching.Memory;
using siteplatform.Util;

namespace siteplatform.Controllers;

// Generate standards-compliant XML directly; no third-party sitemap dependency.
public class SitemapController(
    IHttpClientFactory clients, IMemoryCache cache,
    ILogger<SitemapController> logger, ServerSettings settings) : Controller
{
    private static readonly XNamespace Sm = "http://www.sitemaps.org/schemas/sitemap/0.9";
    private static readonly XNamespace News = "http://www.google.com/schemas/sitemap-news/0.9";
    private static readonly XNamespace Image = "http://www.google.com/schemas/sitemap-image/1.1";
    private const int PageSize = 10_000;
    private const string ListingCacheKey = "sitemap-listings-v1";
    private sealed record Listing(string CountryCode, string Exchange, string Symbol);

    // Fixed public origin avoids generating internal/proxy URLs or trusting Host headers.
    private string Absolute(string path) => settings.SitemapBaseUrl.TrimEnd('/') + path;

    [HttpGet("/sitemap")]
    [HttpGet("/sitemap/index")]
    [HttpGet("/sitemap.xml")]
    public async Task<IActionResult> Index(CancellationToken cancellationToken)
    {
        try
        {
            var listings = await GetListings(cancellationToken);
            var root = new XElement(Sm + "sitemapindex",
                SitemapLink("/sitemap-articles.xml"));
            for (int i = 0; i < (listings.Length + (long)PageSize - 1) / PageSize; i++)
                root.Add(SitemapLink($"/sitemap-instruments-{i + 1}.xml"));
            return Xml(root);
        }
        catch (Exception ex) when (ex is HttpRequestException or JsonException or TaskCanceledException)
        {
            return Unavailable(ex);
        }
    }

    [HttpGet("/sitemap-instruments-{page:int}.xml")]
    public async Task<IActionResult> Instruments(int page, CancellationToken cancellationToken)
    {
        if (page < 1) return NotFound();
        try
        {
            var listings = await GetListings(cancellationToken);
            long offset = ((long)page - 1) * PageSize;
            if (offset >= listings.Length) return NotFound();
            var root = new XElement(Sm + "urlset",
                listings.Skip((int)offset).Take(PageSize).Select(path =>
                    new XElement(Sm + "url", new XElement(Sm + "loc", Absolute(path)))));
            // No fabricated lastmod: the catalog does not expose a dashboard modification timestamp.
            return Xml(root);
        }
        catch (Exception ex) when (ex is HttpRequestException or JsonException or TaskCanceledException)
        {
            return Unavailable(ex);
        }
    }

    [HttpGet("/sitemap-articles.xml")]
    public async Task<IActionResult> Articles(CancellationToken cancellationToken)
    {
        try
        {
            using var client = clients.CreateClient("Sitemap");
            var api = settings.PublicApiUrl.TrimEnd('/');
            var latest = await client.GetFromJsonAsync<List<StoryPublishedModel>>(
                $"{api}/article/latest?count=18", cancellationToken)
                ?? throw new JsonException("Missing latest articles.");
            var rest = await client.GetFromJsonAsync<List<StoryPublishedModel>>(
                $"{api}/article/latest?count=3000&offset=18", cancellationToken)
                ?? throw new JsonException("Missing article catalog.");
            var root = new XElement(Sm + "urlset", new XAttribute(XNamespace.Xmlns + "news", News),
                new XAttribute(XNamespace.Xmlns + "image", Image));
            var seen = new HashSet<string>(StringComparer.Ordinal);
            foreach (var article in latest.Concat(rest))
            {
                if (string.IsNullOrWhiteSpace(article.SlugTitle)) continue;
                var path = "/s/" + Uri.EscapeDataString(article.SlugTitle);
                if (!seen.Add(path)) continue;
                var node = new XElement(Sm + "url", new XElement(Sm + "loc", Absolute(path)));
                XElement? newsNode = null;
                if (DateTimeOffset.TryParse(article.Timestamp, CultureInfo.InvariantCulture,
                    DateTimeStyles.AssumeUniversal, out var published))
                {
                    var modified = article.Updated?.ToUniversalTime() ?? published.UtcDateTime;
                    node.Add(new XElement(Sm + "lastmod", modified.ToString("yyyy-MM-dd'T'HH:mm:ss'Z'", CultureInfo.InvariantCulture)));
                    // Google News metadata is only applicable to articles published in the last two days.
                    if (published >= DateTimeOffset.UtcNow.AddDays(-2) && published <= DateTimeOffset.UtcNow && latest.Contains(article))
                    {
                        var language = string.IsNullOrWhiteSpace(article.LangCode) ? "en" : article.LangCode;
                        if (language.Length == 3)
                        {
                            language = CultureInfo.GetCultures(CultureTypes.NeutralCultures)
                                .FirstOrDefault(c => c.ThreeLetterISOLanguageName == language)?.TwoLetterISOLanguageName ?? language;
                        }
                        var title = string.IsNullOrEmpty(article.StoryTitle) ? article.EmptyTitle : article.StoryTitle;
                        newsNode = new XElement(News + "news",
                            new XElement(News + "publication", new XElement(News + "name", "ICPress"),
                                new XElement(News + "language", language)),
                            new XElement(News + "publication_date", published.ToString("yyyy-MM-dd'T'HH:mm:sszzz", CultureInfo.InvariantCulture)),
                            new XElement(News + "title", title));
                    }
                }
                node.Add(new XElement(Sm + "changefreq", "monthly"));
                if (newsNode != null) node.Add(newsNode);
                if (latest.Contains(article))
                {
                    var imageUrl = LinkUtil.GetDefaultImageLinkFromImageInfoMetadata(article.StylingInfo?.TitleBackgroundImage,
                        settings.CDNRequestLargePath, settings.CDNRequestSmallPath);
                    if (Uri.TryCreate(imageUrl, UriKind.Absolute, out var imageUri) &&
                        (imageUri.Scheme == "https" || imageUri.Scheme == "http"))
                        node.Add(new XElement(Image + "image", new XElement(Image + "loc", imageUri.AbsoluteUri)));
                }
                root.Add(node);
            }
            return Xml(root);
        }
        catch (Exception ex) when (ex is HttpRequestException or JsonException or TaskCanceledException)
        {
            return Unavailable(ex);
        }
    }

    private async Task<string[]> GetListings(CancellationToken cancellationToken)
    {
        if (cache.TryGetValue<string[]>(ListingCacheKey, out var cached) && cached != null) return cached;
        using var client = clients.CreateClient("Sitemap");
        var rows = await client.GetFromJsonAsync<List<Listing>>(
            settings.PublicApiUrl.TrimEnd('/') + "/Instrument/sitemap-listings", cancellationToken)
            ?? throw new JsonException("Missing instrument catalog.");
        var paths = rows.Select(row =>
        {
            if (string.IsNullOrWhiteSpace(row.CountryCode) || row.CountryCode.Length != 2 ||
                string.IsNullOrWhiteSpace(row.Exchange) || row.Exchange.Length > 32 ||
                string.IsNullOrWhiteSpace(row.Symbol) || row.Symbol.Length > 32)
                throw new JsonException("Invalid listing returned by instrument catalog.");
            return "/instrument/" + Uri.EscapeDataString(row.CountryCode.ToUpperInvariant()) + "/" +
                Uri.EscapeDataString(row.Exchange) + "/" + Uri.EscapeDataString(row.Symbol);
        }).Distinct(StringComparer.Ordinal).Order(StringComparer.Ordinal).ToArray();
        cache.Set(ListingCacheKey, paths, TimeSpan.FromMinutes(5));
        return paths;
    }

    private XElement SitemapLink(string path) => new(Sm + "sitemap", new XElement(Sm + "loc", Absolute(path)));

    private IActionResult Xml(XElement root)
    {
        Response.Headers.CacheControl = "public, max-age=300";
        return Content(new XDocument(root).ToString(SaveOptions.DisableFormatting), "application/xml", Encoding.UTF8);
    }

    private IActionResult Unavailable(Exception ex)
    {
        logger.LogError(ex, "Sitemap source unavailable");
        Response.Headers.CacheControl = "no-store";
        Response.Headers.RetryAfter = "300";
        return StatusCode(503, "Sitemap data is temporarily unavailable.");
    }
}
