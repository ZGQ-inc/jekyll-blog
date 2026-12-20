# frozen_string_literal: true

require 'cgi'
require 'nokogiri'
require 'securerandom'

# ==============================================================================
# Material Design 3 Enhanced Media Plugin for Jekyll
#
# Supports:
# 1. MP4 / WebM Video:
#    - `autoplay` (default: false): when true, video is muted, playsinline,
#      native autoplay attribute is stripped, and JS plays only when scrolled
#      into view (pausing when scrolled out).
#    - `alpha` (default: true): when false, displays a theme-color & light/dark
#      adaptive checkerboard background behind the video.
#    - Works with:
#        <video src="/assets/videos/demo.webm" autoplay="true" alpha="false" loop controls></video>
#        ![demo](/assets/videos/demo.mp4){: autoplay="true" alpha="false" loop }
#        {% video src="/assets/videos/demo.webm" autoplay=true alpha=false loop=true controls=true %}
#
# 2. Animated WebP / AVIF Images (GIF is intentionally NOT supported):
#    - Auto-detects animated local .webp (VP8X animation bit / ANIM chunk) and
#      animated local .avif (ISO BMFF `avis` brand), or explicit autoplay="true".
#    - Defers loading/playback until scrolled into view via IntersectionObserver,
#      with pause/play/replay controls & canvas freeze frame.
#    - `alpha` (default: true): when false, displays the themed checkerboard grid.
#    - Works with:
#        ![demo](/assets/images/anim.webp)
#        ![demo](/assets/images/anim.avif){: autoplay="true" alpha="false" }
#        <img src="https://example.com/anim.webp" autoplay="true" alpha="false" />
#        {% anim src="/assets/images/anim.webp" alpha=false autoplay=true %}
# ==============================================================================

module Jekyll
  module MediaEnhancer
    VIDEO_EXT_REGEX = /\.(?:mp4|webm)(?:[?#]|$)/i
    ANIM_IMG_EXT_REGEX = /\.(?:webp|avif)(?:[?#]|$)/i
    GIF_EXT_REGEX = /\.gif(?:[?#]|$)/i

    MD_VIDEO_PATTERN = /^[ \t]*!\[(?<alt>[^\]]*)\]\([ \t]*(?<url>[^\s)]+?\.(?:mp4|webm)(?:\?[^)\s]*|#[^)\s]*)?)[ \t]*(?:\s+(?:"(?<title1>[^"]*)"|'(?<title2>[^']*)'))?[ \t]*\)(?:[ \t]*\r?\n[ \t]*\{:(?<ial2>[^}]+)\}|(?:[ \t]*\{:(?<ial1>[^}]+)\}))?[ \t]*$/i

    TRANSPARENT_PLACEHOLDER = 'data:image/svg+xml,%3Csvg%20xmlns=%22http://www.w3.org/2000/svg%22%20viewBox=%220%200%201%201%22%3E%3C/svg%3E'

    def self.truthy?(val, default = false)
      return default if val.nil?
      s = val.to_s.strip.downcase
      return true if s.empty? || %w[true 1 yes on autoplay].include?(s)
      return false if %w[false 0 no off].include?(s)

      default
    end

    def self.parse_kv(str)
      opts = {}
      return opts if str.nil? || str.strip.empty?

      str.scan(/([a-zA-Z_][a-zA-Z0-9_-]*)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s,}]+))/) do |k, v1, v2, v3|
        opts[k.downcase] = v1 || v2 || v3
      end
      # Standalone boolean flags in Liquid tags / Kramdown IAL (e.g. `autoplay loop controls`)
      stripped = str.gsub(/([a-zA-Z_][a-zA-Z0-9_-]*)\s*=\s*(?:"[^"]*"|'[^']*'|[^\s,}]+)/, ' ')
      %w[autoplay loop controls muted no-alpha noalpha].each do |flag|
        if stripped =~ /(?:^|\s|\.)#{Regexp.escape(flag)}(?=\s|$)/i
          if flag == 'no-alpha' || flag == 'noalpha'
            opts['alpha'] = 'false'
          else
            opts[flag] = 'true' unless opts.key?(flag)
          end
        end
      end
      opts
    end

    # Safely resolve a local asset URL against site.source (reject path traversal)
    def self.resolve_local_file(url, site_source, doc_path = nil)
      return nil if url.nil? || url.strip.empty?
      clean = url.strip
      return nil if clean =~ %r{^(?:https?://|//|data:|blob:)}i

      rel = clean.split('?').first.split('#').first.sub(%r{^/}, '')
      return nil if rel.empty?

      root = File.expand_path(site_source)
      candidates = [File.expand_path(rel, root)]
      candidates << File.expand_path(rel, File.dirname(doc_path)) if doc_path

      candidates.find do |path|
        path.start_with?("#{root}#{File::SEPARATOR}") && File.file?(path)
      end
    end

    # Detect animated WebP via RIFF VP8X animation flag (bit 1) or ANIM chunk
    def self.animated_webp?(file_path)
      return false unless file_path && File.file?(file_path)

      data = File.binread(file_path, 4096)
      return false unless data && data.bytesize >= 16
      return false unless data.byteslice(0, 4) == 'RIFF' && data.byteslice(8, 4) == 'WEBP'

      pos = 12
      limit = data.bytesize
      while pos + 8 <= limit
        fourcc = data.byteslice(pos, 4)
        chunk_size = data.byteslice(pos + 4, 4).unpack1('V')
        return true if fourcc == 'ANIM'

        if fourcc == 'VP8X' && pos + 9 <= limit
          flags = data.getbyte(pos + 8)
          return true if (flags & 0x02) != 0
        end

        break if chunk_size < 0
        step = 8 + chunk_size + (chunk_size & 1)
        break if step <= 0 || pos + step > limit

        pos += step
      end

      false
    rescue StandardError
      false
    end

    # Detect animated AVIF via ISO BMFF `ftyp` box brand `avis`
    def self.animated_avif?(file_path)
      return false unless file_path && File.file?(file_path)

      data = File.binread(file_path, 256)
      return false unless data && data.bytesize >= 16
      return false unless data.byteslice(4, 4) == 'ftyp'

      box_size = data.byteslice(0, 4).unpack1('N')
      box_end = box_size >= 16 ? [box_size, data.bytesize].min : data.bytesize
      major_brand = data.byteslice(8, 4)
      return true if major_brand == 'avis'

      pos = 16
      while pos + 4 <= box_end
        return true if data.byteslice(pos, 4) == 'avis'
        pos += 4
      end

      false
    rescue StandardError
      false
    end

    def self.detect_animated_format(url, site_source, doc_path = nil)
      return nil if url.nil? || url.empty?
      return nil if url =~ GIF_EXT_REGEX

      path = resolve_local_file(url, site_source, doc_path)
      return nil unless path

      if url =~ /\.webp(?:[?#]|$)/i
        return 'webp' if animated_webp?(path)
      elsif url =~ /\.avif(?:[?#]|$)/i
        return 'avif' if animated_avif?(path)
      end

      nil
    end

    def self.build_video_tag(opts, url, alt = '')
      autoplay = truthy?(opts['autoplay'], false)
      alpha = truthy?(opts['alpha'], true)
      controls = opts.key?('controls') ? truthy?(opts['controls'], true) : true
      loop_val = truthy?(opts['loop'], false)
      poster = opts['poster'] || opts['data-poster']
      width = opts['width'] || opts['w']
      height = opts['height'] || opts['h']
      extra_class = opts['class'].to_s.strip

      ext = url.to_s.split('?').first.split('#').first.downcase.end_with?('.webm') ? 'webm' : 'mp4'
      mime = ext == 'webm' ? 'video/webm' : 'video/mp4'

      attrs = []
      attrs << %(src="#{CGI.escapeHTML(url)}")
      attrs << %(data-video-format="#{ext}")
      attrs << %(data-autoplay="#{autoplay ? 'true' : 'false'}")
      attrs << %(data-alpha="#{alpha ? 'true' : 'false'}")
      attrs << (autoplay ? 'preload="none"' : 'preload="metadata"')
      attrs << %(loading="lazy")
      attrs << 'playsinline=""'
      attrs << 'muted=""' if autoplay || truthy?(opts['muted'], false)
      attrs << 'loop=""' if loop_val
      attrs << 'controls=""' if controls
      attrs << %(poster="#{CGI.escapeHTML(poster)}") if poster && !poster.empty?
      attrs << %(width="#{CGI.escapeHTML(width)}") if width && !width.empty?
      attrs << %(height="#{CGI.escapeHTML(height)}") if height && !height.empty?
      attrs << %(aria-label="#{CGI.escapeHTML(alt)}") if alt && !alt.empty?
      attrs << %(title="#{CGI.escapeHTML(alt)}") if alt && !alt.empty?

      classes = ['md3-managed-video']
      classes << 'has-alpha-checkerboard' unless alpha
      classes << extra_class unless extra_class.empty?
      attrs << %(class="#{CGI.escapeHTML(classes.join(' '))}")

      %(<video #{attrs.join(' ')}><source src="#{CGI.escapeHTML(url)}" type="#{mime}"></video>)
    end

    def self.build_anim_img_html(opts, url, alt = '', format = nil, is_inline = false)
      return %(<span class="inline-media-unsupported" title="GIF 格式不受支持">暂不支持 GIF 格式（请使用 WebP / AVIF）</span>) if url.to_s =~ GIF_EXT_REGEX

      autoplay = opts.key?('autoplay') ? truthy?(opts['autoplay'], true) : true
      alpha = truthy?(opts['alpha'], true)
      poster = opts['poster'] || opts['data-poster']
      width = opts['width'] || opts['w']
      height = opts['height'] || opts['h']
      extra_class = opts['class'].to_s.strip

      fmt = format || (url.to_s =~ /\.avif(?:[?#]|$)/i ? 'avif' : 'webp')
      tag = is_inline ? 'span' : 'div'

      wrapper_classes = ['md3-anim-media', "anim-format-#{fmt}"]
      wrapper_classes << 'is-inline' if is_inline
      wrapper_classes << 'has-alpha-checkerboard' unless alpha
      wrapper_classes << 'is-paused' unless autoplay
      wrapper_classes << extra_class unless extra_class.empty?

      style_parts = []
      style_parts << "width: #{CGI.escapeHTML(width =~ /[a-zA-Z%]/ ? width : "#{width}px")};" if width && !width.empty?
      style_parts << "height: #{CGI.escapeHTML(height =~ /[a-zA-Z%]/ ? height : "#{height}px")};" if height && !height.empty?
      style_attr = style_parts.empty? ? '' : %( style="#{style_parts.join(' ')}")

      img_src = poster && !poster.empty? ? CGI.escapeHTML(poster) : TRANSPARENT_PLACEHOLDER
      img_classes = ['anim-media-img']
      img_classes << 'is-poster-shown' if poster && !poster.empty?

      badge_label = fmt.upcase
      initial_btn_icon = autoplay ? 'pause' : 'play_arrow'
      initial_btn_label = autoplay ? '暂停动画' : '播放动画'

      <<~HTML.strip
        <#{tag} class="#{wrapper_classes.join(' ')}" data-anim-media="true" data-anim-format="#{fmt}" data-autoplay="#{autoplay ? 'true' : 'false'}" data-alpha="#{alpha ? 'true' : 'false'}" data-src="#{CGI.escapeHTML(url)}"#{poster && !poster.empty? ? %( data-poster="#{CGI.escapeHTML(poster)}") : ''}#{style_attr}>
          <img class="#{img_classes.join(' ')}" src="#{img_src}" data-src="#{CGI.escapeHTML(url)}" alt="#{CGI.escapeHTML(alt)}" loading="lazy" decoding="async" />
          <canvas class="anim-freeze-canvas" aria-hidden="true"></canvas>
          <span class="anim-media-badge" aria-hidden="true">#{badge_label}</span>
          <span class="anim-media-controls">
            <button type="button" class="anim-ctrl-btn btn-anim-toggle" aria-label="#{initial_btn_label}" title="#{initial_btn_label}">
              <span class="material-symbols-outlined" aria-hidden="true">#{initial_btn_icon}</span>
            </button>
            <button type="button" class="anim-ctrl-btn btn-anim-replay" aria-label="重新播放" title="重新播放">
              <span class="material-symbols-outlined" aria-hidden="true">replay</span>
            </button>
            <button type="button" class="anim-ctrl-btn btn-anim-alpha#{alpha ? '' : ' is-active'}" aria-label="#{alpha ? '显示透明通道棋盘格' : '隐藏透明通道棋盘格'}" title="#{alpha ? '显示透明棋盘格' : '切换为透明背景'}">
              <span class="material-symbols-outlined" aria-hidden="true">grid_on</span>
            </button>
          </span>
        </#{tag}>
      HTML
    end
  end

  # Liquid Tag: {% video src="/assets/videos/demo.webm" autoplay=true alpha=false loop=true controls=true %}
  class VideoTag < Liquid::Tag
    def initialize(tag_name, markup, tokens)
      super
      @markup = markup.strip
    end

    def render(_context)
      opts = MediaEnhancer.parse_kv(@markup)
      url = opts['src'] || opts['url'] || @markup.split(/\s+/).first.to_s.gsub(/^["']|["']$/, '')
      return '' if url.nil? || url.empty?

      alt = opts['title'] || opts['alt'] || ''
      "\n\n#{MediaEnhancer.build_video_tag(opts, url, alt)}\n\n"
    end
  end

  # Liquid Tag: {% anim src="/assets/images/demo.webp" autoplay=true alpha=false alt="..." %}
  class AnimMediaTag < Liquid::Tag
    def initialize(tag_name, markup, tokens)
      super
      @markup = markup.strip
    end

    def render(context)
      opts = MediaEnhancer.parse_kv(@markup)
      url = opts['src'] || opts['url'] || @markup.split(/\s+/).first.to_s.gsub(/^["']|["']$/, '')
      return '' if url.nil? || url.empty?

      if url =~ MediaEnhancer::GIF_EXT_REGEX
        return %(<span class="inline-media-unsupported" title="GIF 格式不受支持">暂不支持 GIF 格式（请使用 WebP / AVIF）</span>)
      end

      alt = opts['alt'] || opts['title'] || '动态图片'
      site = context.registers[:site]
      site_source = site ? site.source : Dir.pwd
      fmt = MediaEnhancer.detect_animated_format(url, site_source) || (url =~ /\.avif(?:[?#]|$)/i ? 'avif' : 'webp')
      "\n\n#{MediaEnhancer.build_anim_img_html(opts, url, alt, fmt, false)}\n\n"
    end
  end
end

Liquid::Template.register_tag('video', Jekyll::VideoTag)
Liquid::Template.register_tag('anim', Jekyll::AnimMediaTag)

# Step A (:pre_render): Convert standalone Markdown video syntax ![alt](foo.mp4|webm){: autoplay="true" alpha="false" }
Jekyll::Hooks.register [:posts, :pages, :documents], :pre_render do |doc|
  content = doc.content
  next if content.nil? || content.empty?
  next unless content =~ /\.(?:mp4|webm)/i

  content = content.dup
  protected_blocks = []

  # Protect fenced code blocks (4+ then 3+) and inline code
  content = content.gsub(/^(`{4,})([^\r\n]*)\r?\n.*?\r?\n^\1\s*$/m) do |block|
    protected_blocks << block
    "__MEDIA_ENHANCER_PROTECTED_#{protected_blocks.length - 1}__"
  end
  content = content.gsub(/(`+)(.+?)\1/m) do |match|
    protected_blocks << match
    "__MEDIA_ENHANCER_PROTECTED_#{protected_blocks.length - 1}__"
  end

  content = content.gsub(Jekyll::MediaEnhancer::MD_VIDEO_PATTERN) do
    alt = $~[:alt].to_s.strip
    url = $~[:url].to_s.strip
    title = ($~[:title1] || $~[:title2]).to_s.strip
    ial_str = ($~[:ial1] || $~[:ial2]).to_s.strip
    opts = Jekyll::MediaEnhancer.parse_kv(ial_str)
    opts['title'] ||= title unless title.empty?

    "\n\n#{Jekyll::MediaEnhancer.build_video_tag(opts, url, alt.empty? ? title : alt)}\n\n"
  end

  (protected_blocks.length - 1).downto(0) do |i|
    content = content.gsub("__MEDIA_ENHANCER_PROTECTED_#{i}__", protected_blocks[i])
  end

  doc.content = content
end

# Step B (:post_convert): Normalize all <video> and WebP/AVIF <img> nodes via Nokogiri
Jekyll::Hooks.register [:posts, :pages, :documents], :post_convert do |doc|
  content = doc.content
  next if content.nil? || content.empty?
  next unless content.downcase.include?('<video') || content.downcase.include?('.webp') || content.downcase.include?('.avif')

  site_source = doc.site ? doc.site.source : Dir.pwd
  doc_path = doc.path
  html = Nokogiri::HTML::DocumentFragment.parse(content)
  modified = false

  # 1. Normalize <video> elements (mp4 / webm)
  html.css('video').each do |video|
    next if video.ancestors('pre, code, script, style, textarea').any?

    # Check source URLs
    src_url = video['src'].to_s.strip
    if src_url.empty?
      first_source = video.at_css('source[src]')
      src_url = first_source['src'].to_s.strip if first_source
    end

    # Parse autoplay (default: false)
    raw_autoplay = if video.key?('data-autoplay')
                     video['data-autoplay']
                   elsif video.key?('autoplay')
                     video['autoplay']
                   else
                     nil
                   end
    autoplay = Jekyll::MediaEnhancer.truthy?(raw_autoplay, false)

    # Parse alpha (default: true)
    cls = video['class'].to_s
    has_no_alpha_class = cls =~ /\b(?:no-alpha|noalpha)\b/i
    raw_alpha = if video.key?('data-alpha')
                  video['data-alpha']
                elsif video.key?('alpha')
                  video['alpha']
                elsif has_no_alpha_class
                  'false'
                else
                  nil
                end
    alpha = Jekyll::MediaEnhancer.truthy?(raw_alpha, true)

    # Always strip raw HTML autoplay so browser never plays before scroll into view
    # (and so autoplay="false" never falsely autoplays under HTML boolean semantics!)
    video.remove_attribute('autoplay')
    video.remove_attribute('alpha')
    video['data-autoplay'] = autoplay ? 'true' : 'false'
    video['data-alpha'] = alpha ? 'true' : 'false'
    video['playsinline'] = '' unless video.key?('playsinline')
    video['loading'] = 'lazy' unless video.key?('loading')
    unless video.key?('preload')
      video['preload'] = autoplay ? 'none' : 'metadata'
    end

    if autoplay
      video['muted'] = ''
    end

    if src_url =~ /\.webm(?:[?#]|$)/i
      video['data-video-format'] ||= 'webm'
    elsif src_url =~ /\.mp4(?:[?#]|$)/i
      video['data-video-format'] ||= 'mp4'
    end

    existing_classes = cls.split(/\s+/).reject(&:empty?)
    existing_classes << 'has-alpha-checkerboard' if !alpha && !existing_classes.include?('has-alpha-checkerboard')
    video['class'] = existing_classes.join(' ') unless existing_classes.empty?

    modified = true
  end

  # 2. Enhance animated WebP / AVIF <img> elements & alpha=false WebP/AVIF images
  html.css('img').each do |img|
    next if img.ancestors('pre, code, script, style, textarea, .md3-svg-viewer, .inline-sticker, .md3-anim-media').any?
    cls = img['class'].to_s
    next if cls =~ /\b(?:inline-emoji|inline-icon|inline-badge-img|inline-sticker-img|anim-media-img|svg-canvas-img)\b/i

    src = img['src'].to_s.strip
    next if src.empty?

    # 2a. Opt-in Markdown sticker syntax: ![alt](x.webp|svg){: .sticker size="48px" alpha="false" }
    if cls =~ /\b(?:sticker|inline-sticker)\b/i
      if defined?(Jekyll::InlineAssets)
        markup_parts = [%(src="#{src}")]
        markup_parts << %(size="#{img['size'] || img['width']}") if (img['size'] || img['width'])
        markup_parts << %(alpha="#{img['alpha'] || img['data-alpha']}") if (img['alpha'] || img['data-alpha'])
        markup_parts << %(autoplay="#{img['autoplay'] || img['data-autoplay']}") if (img['autoplay'] || img['data-autoplay'])
        markup_parts << %(title="#{img['alt']}") if img['alt'] && !img['alt'].empty?
        markup_parts << %(label="#{img['data-label'] || img['label']}") if (img['data-label'] || img['label'])
        extra = cls.gsub(/\b(?:sticker|inline-sticker)\b/i, '').strip
        markup_parts << %(class="#{extra}") unless extra.empty?
        sticker_html = Jekyll::InlineAssets.render_sticker(markup_parts.join(' '), site_source)
        img.replace(Nokogiri::HTML::DocumentFragment.parse(sticker_html))
        modified = true
      end
      next
    end

    # Skip GIFs completely — intentionally unsupported
    next if src =~ Jekyll::MediaEnhancer::GIF_EXT_REGEX
    next unless src =~ Jekyll::MediaEnhancer::ANIM_IMG_EXT_REGEX

    has_explicit_autoplay = img.key?('autoplay') || img.key?('data-autoplay') || img.key?('animate') || img.key?('animated') || (cls =~ /\b(?:animated|autoplay)\b/i)
    has_no_alpha_class = !!(cls =~ /\b(?:no-alpha|noalpha)\b/i)
    raw_alpha = if img.key?('data-alpha')
                  img['data-alpha']
                elsif img.key?('alpha')
                  img['alpha']
                elsif has_no_alpha_class
                  'false'
                else
                  nil
                end
    alpha = Jekyll::MediaEnhancer.truthy?(raw_alpha, true)

    detected_fmt = Jekyll::MediaEnhancer.detect_animated_format(src, site_source, doc_path)
    is_animated = !detected_fmt.nil? || (img.key?('autoplay') && Jekyll::MediaEnhancer.truthy?(img['autoplay'], true)) ||
                  (img.key?('data-autoplay') && Jekyll::MediaEnhancer.truthy?(img['data-autoplay'], true)) ||
                  (img.key?('animate') && Jekyll::MediaEnhancer.truthy?(img['animate'], true)) ||
                  (img.key?('animated') && Jekyll::MediaEnhancer.truthy?(img['animated'], true)) ||
                  !(cls =~ /\b(?:animated|autoplay)\b/i).nil?

    # Explicit autoplay="false" on an animated image should still use our viewer so user can play/pause!
    if has_explicit_autoplay || !detected_fmt.nil?
      autoplay_val = if img.key?('data-autoplay')
                       img['data-autoplay']
                     elsif img.key?('autoplay')
                       img['autoplay']
                     else
                       'true'
                     end
      opts = {
        'autoplay' => autoplay_val,
        'alpha' => alpha ? 'true' : 'false',
        'poster' => img['poster'] || img['data-poster'],
        'width' => img['width'],
        'height' => img['height'],
        'class' => cls.gsub(/\b(?:animated|autoplay|no-alpha|noalpha)\b/i, '').strip
      }
      fmt = detected_fmt || (src =~ /\.avif(?:[?#]|$)/i ? 'avif' : 'webp')
      parent = img.parent
      is_block_solo = parent && parent.name == 'p' && parent.children.all? { |c| c == img || (c.text? && c.text.strip.empty?) }
      replacement_html = Jekyll::MediaEnhancer.build_anim_img_html(opts, src, img['alt'].to_s, fmt, !is_block_solo)
      node = Nokogiri::HTML::DocumentFragment.parse(replacement_html)
      if is_block_solo
        parent.replace(node)
      else
        img.replace(node)
      end
      modified = true
    elsif !alpha
      # Static WebP/AVIF with alpha="false" -> apply themed checkerboard directly
      img.remove_attribute('alpha')
      img['data-alpha'] = 'false'
      existing_classes = cls.split(/\s+/).reject { |c| c.empty? || c =~ /^(?:no-alpha|noalpha)$/i }
      existing_classes << 'has-alpha-checkerboard'
      img['class'] = existing_classes.join(' ')
      modified = true
    end
  end

  doc.content = html.to_html if modified
end
