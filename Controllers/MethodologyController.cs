using Microsoft.AspNetCore.Mvc;

namespace siteplatform.Controllers;

[Route("methodology")]
public sealed class MethodologyController : Controller
{
    [HttpGet]
    [ResponseCache(Duration = 3600, VaryByHeader = "Cookie")]
    public IActionResult Index() => View();
}
