using System;
using System.Threading;
using System.Security.Cryptography;
using System.Text;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Input;
using System.Windows.Media;
using System.Windows.Media.Animation;
using System.Windows.Media.Effects;
using System.Windows.Threading;

static class RbxLogin {
    static Brush Ink(string hex) { return (Brush)new BrushConverter().ConvertFromString(hex); }
    static Button ActionButton(string label, string background, string foreground, int radius) {
        var edge = new FrameworkElementFactory(typeof(Border));
        edge.SetValue(Border.CornerRadiusProperty, new CornerRadius(radius));
        edge.SetValue(Border.BackgroundProperty, new TemplateBindingExtension(Control.BackgroundProperty));
        var content = new FrameworkElementFactory(typeof(ContentPresenter));
        content.SetValue(FrameworkElement.HorizontalAlignmentProperty, HorizontalAlignment.Center);
        content.SetValue(FrameworkElement.VerticalAlignmentProperty, VerticalAlignment.Center);
        edge.AppendChild(content);
        var button = new Button { Content=label, Background=Ink(background), Foreground=Ink(foreground),
            Cursor=Cursors.Hand, FontSize=16, FontWeight=FontWeights.SemiBold,
            Template=new ControlTemplate(typeof(Button)) { VisualTree=edge } };
        button.MouseEnter += delegate { button.Opacity=0.85; };
        button.MouseLeave += delegate { button.Opacity=1; };
        return button;
    }
    static int Show() {
        int result=130;
        bool waiting=false;
        var window = new Window { Width=460, Height=346, WindowStartupLocation=WindowStartupLocation.CenterScreen,
            Title="RBX CLI", AllowsTransparency=true, WindowStyle=WindowStyle.None, ResizeMode=ResizeMode.NoResize,
            Background=Brushes.Transparent, FontFamily=new FontFamily("Segoe UI, Microsoft YaHei UI") };
        var grid=new Grid();
        window.Content=new Border { Margin=new Thickness(20), Background=Brushes.White, CornerRadius=new CornerRadius(24),
            Effect=new DropShadowEffect { BlurRadius=19, ShadowDepth=4, Direction=270, Opacity=0.16 }, Child=grid };
        grid.Background=Brushes.Transparent;
        grid.MouseLeftButtonDown += delegate(object sender, MouseButtonEventArgs e) {
            if (e.OriginalSource==grid) window.DragMove();
        };
        var stack=new StackPanel { Margin=new Thickness(30,31,30,0) };
        grid.Children.Add(stack);
        var close=ActionButton("×","#F1F2F5","#60636A",14);
        close.Width=close.Height=28;
        close.HorizontalAlignment=HorizontalAlignment.Right;
        close.VerticalAlignment=VerticalAlignment.Top;
        close.Margin=new Thickness(0,12,12,0);
        close.IsCancel=true;
        close.Click += delegate { window.Close(); };
        grid.Children.Add(close);
        using (var stream=typeof(RbxLogin).Assembly.GetManifestResourceStream("guard-mark.svg")) {
            var svg=new System.Xml.XmlDocument { XmlResolver=null };
            svg.Load(stream);
            var path=(System.Xml.XmlElement)svg.GetElementsByTagName("path")[0];
            stack.Children.Add(new System.Windows.Shapes.Path {
                Data=Geometry.Parse("F0 " + path.GetAttribute("d")), Fill=Ink("#202124"),
                Width=54, Height=54, Stretch=Stretch.Uniform, HorizontalAlignment=HorizontalAlignment.Center
            });
        }
        var title=new TextBlock { Text="登录 RBX CLI", Foreground=Ink("#191A1E"), TextAlignment=TextAlignment.Center,
            Margin=new Thickness(0,10,0,22), FontWeight=FontWeights.SemiBold, FontSize=25 };
        stack.Children.Add(title);
        var field=new Grid();
        var frame=new Border { Height=46, Child=field, CornerRadius=new CornerRadius(11), BorderThickness=new Thickness(1),
            Background=Ink("#F5F6F8"), BorderBrush=Ink("#E2E4E8") };
        stack.Children.Add(frame);
        var box=new PasswordBox { Background=Brushes.Transparent, BorderThickness=new Thickness(0), FontSize=15,
            VerticalContentAlignment=VerticalAlignment.Center, Padding=new Thickness(13,0,13,0), MaxLength=32768 };
        var hint=new TextBlock { Text="粘贴 .ROBLOSECURITY", FontSize=15, Foreground=Ink("#727680"),
            Margin=new Thickness(14,0,0,0), VerticalAlignment=VerticalAlignment.Center, IsHitTestVisible=false };
        System.Windows.Automation.AutomationProperties.SetName(box,"RBX CLI .ROBLOSECURITY");
        field.Children.Add(box);
        field.Children.Add(hint);
        box.GotKeyboardFocus += delegate { frame.BorderBrush=Ink("#007AFF"); };
        box.LostKeyboardFocus += delegate { frame.BorderBrush=Ink("#E2E4E8"); };
        var login=ActionButton("登录","#0075F5","#FFFFFF",11);
        login.Height=46;
        login.Margin=new Thickness(0,16,0,0);
        login.IsDefault=true;
        stack.Children.Add(login);
        box.PasswordChanged += delegate { hint.Visibility=box.SecurePassword.Length==0 ? Visibility.Visible : Visibility.Hidden; };
        window.Closing += delegate(object sender, System.ComponentModel.CancelEventArgs e) { e.Cancel=waiting; };
        window.ContentRendered += delegate {
            box.Focus();
            if (SystemParameters.ClientAreaAnimation) grid.BeginAnimation(UIElement.OpacityProperty,
                new DoubleAnimation(0,1,TimeSpan.FromMilliseconds(170)));
        };
        login.Click += delegate {
            if (waiting) return;
            if (result!=130) { window.Close(); return; }
            if (box.SecurePassword.Length==0) { box.Focus(); return; }
            if (MessageBox.Show(window,
                "RBX CLI 将使用此会话并在本机加密保存，创建或接管个人 RBX_CLI 密钥。\n\n授权覆盖全部资源，包括写入、删除和涉及 Robux 的操作。新密钥允许任意 IPv4。接管时可能使旧密钥失效。\n\n仅在信任此工具时继续。",
                "授权 RBX CLI", MessageBoxButton.OKCancel, MessageBoxImage.Warning, MessageBoxResult.Cancel)!=MessageBoxResult.OK) return;
            waiting=true;
            box.IsEnabled=close.IsEnabled=login.IsEnabled=false;
            login.Content="正在登录…";
            byte[] bytes=Encoding.UTF8.GetBytes(box.Password);
            box.Clear();
            hint.Text="正在验证会话";
            try {
                var encrypted=ProtectedData.Protect(bytes,null,DataProtectionScope.CurrentUser);
                Console.WriteLine(Convert.ToBase64String(encrypted));
                Console.Out.Flush();
            } catch { waiting=false; result=1; window.Close(); }
            finally { Array.Clear(bytes,0,bytes.Length); }
        };
        var reader=new Thread(new ThreadStart(delegate {
            string status=null;
            try { status=Console.ReadLine(); } catch { }
            window.Dispatcher.BeginInvoke(new Action(delegate {
                waiting=false;
                if (status==null) { window.Close(); return; }
                result=status=="ok" ? 0 : 1;
                close.IsEnabled=true;
                if (result==0) {
                    title.Text="登录成功";
                    hint.Text="凭证已在本机加密保存";
                    login.Background=Ink("#16874E");
                    login.Content="✓";
                    var timer=new DispatcherTimer { Interval=TimeSpan.FromMilliseconds(950) };
                    timer.Tick += delegate { timer.Stop(); window.Close(); };
                    timer.Start();
                } else {
                    title.Text="登录未完成";
                    hint.Text=status=="invalid" ? "会话已失效，请重新登录" : "请检查网络或密钥配置";
                    login.Content="关闭";
                    login.IsEnabled=true;
                }
            }));
        })) { IsBackground=true };
        reader.Start();
        window.ShowDialog();
        return result;
    }
    [STAThread]
    static int Main() {
        try {
            if (!Console.IsInputRedirected || !Console.IsOutputRedirected || Console.ReadLine()!="RBX_CLI_LOGIN_V1") return 1;
            using (var mutex=new Mutex(false,@"Local\RBX_CLI_LoginDialog")) {
                try { if (!mutex.WaitOne(0)) return 2; } catch (AbandonedMutexException) {}
                return Show();
            }
        } catch { return 1; }
    }
}
