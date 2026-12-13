source "https://rubygems.org"

gem "jekyll", "~> 4.3"

# Ruby 3.4+ moved standard library gems (used by Liquid / Jekyll / plugins) to bundled gems
gem "bigdecimal"
gem "base64"
gem "csv"
gem "logger"
gem "ostruct"

# Jekyll plugins
group :jekyll_plugins do
  gem "jekyll-feed", "~> 0.17"
  gem "jekyll-sitemap"
  gem "jekyll-seo-tag", "~> 2.8"
end

# Rouge for syntax highlighting
gem "rouge", "~> 4.2"
gem "kramdown-parser-gfm"

# HTML Parsing for custom AST transformers
gem "nokogiri"

# Windows and JRuby specific
platforms :mingw, :x64_mingw, :mswin, :jruby do
  gem "tzinfo", ">= 1", "< 3"
  gem "tzinfo-data"
end

gem "wdm", "~> 0.1", :platforms => [:mingw, :x64_mingw, :mswin]
gem "http_parser.rb", "~> 0.6.0", :platforms => [:jruby]
