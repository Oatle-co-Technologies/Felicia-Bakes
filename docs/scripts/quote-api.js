function feliciaApiUrl(path) {
    const pagesHosts = ["feliciabakes.co.za", "www.feliciabakes.co.za", "vinoliamoekwa.github.io"];
    const apiOrigin = pagesHosts.includes(window.location.hostname)
        ? "https://gysxox0q4qvsh4b6tql4gs0r.fra.prisma.build"
        : "";
    return apiOrigin + path;
}
