import { useState, useRef } from "react";
import { useNavigate } from "react-router-dom";
import {
  getFriendlySignUpErrorMessage,
  isUserAlreadyRegisteredError,
  USER_ALREADY_REGISTERED_MESSAGE,
} from "@/utils/authErrors";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { toast } from "sonner";
import { ArrowLeft, Bike, Mail, Lock, Phone, User, Camera, Upload } from "lucide-react";
import { motion } from "framer-motion";
import logoDuarte from "@/assets/logo-duarte.jpeg";


const RegisterDriver = () => {
  const navigate = useNavigate();
  const [loading, setLoading] = useState(false);
  const [photoFile, setPhotoFile] = useState<File | null>(null);
  const [photoPreview, setPhotoPreview] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const cameraInputRef = useRef<HTMLInputElement>(null);
  const [form, setForm] = useState({
    fullName: "", email: "", phone: "", cpf: "", password: "",
    vehicleType: "moto", vehiclePlate: "",
    pixKey: "", pixKeyType: "cpf",
  });

  const handlePhotoChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const allowed = ["image/jpeg", "image/jpg", "image/png"];
    if (!allowed.includes(file.type.toLowerCase())) {
      toast.error("Formato inválido. Envie apenas JPG ou PNG.");
      e.target.value = "";
      return;
    }
    if (file.size > 5 * 1024 * 1024) {
      toast.error("A foto deve ter no máximo 5MB");
      e.target.value = "";
      return;
    }
    setPhotoFile(file);
    setPhotoPreview(URL.createObjectURL(file));
  };


  const handleChange = (field: string, value: string) => setForm((prev) => ({ ...prev, [field]: value }));


  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!photoFile) {
      toast.error("Envie ou tire uma foto para concluir o cadastro");
      return;
    }
    setLoading(true);

    const cleanEmail = form.email.trim().toLowerCase();
    const cleanPhone = form.phone.trim();
    const cleanCpf = form.cpf.trim();

    try {
      // Pre-validation: Check if phone or CPF is already registered in drivers table
      const digitsPhone = cleanPhone.replace(/\D/g, "");
      const digitsCpf = cleanCpf.replace(/\D/g, "");

      if (digitsPhone.length < 10) {
        throw new Error("Informe um telefone válido com DDD (mínimo 10 dígitos).");
      }

      if (digitsPhone || digitsCpf) {
        const queryFilter = `phone.eq.${cleanPhone},phone.eq.${digitsPhone}${digitsCpf ? `,cpf.eq.${cleanCpf},cpf.eq.${digitsCpf}` : ""}`;
        const { data: existingDrivers } = await supabase
          .from("drivers")
          .select("phone, cpf")
          .or(queryFilter);

        if (existingDrivers && existingDrivers.length > 0) {
          throw new Error("Este telefone ou CPF já está cadastrado no sistema.");
        }
      }

      const doSignUp = async () => {
        const res = await supabase.auth.signUp({
          email: cleanEmail,
          password: form.password,
          options: { data: { full_name: form.fullName.trim() }, emailRedirectTo: window.location.origin },
        });
        if (res.error) throw res.error;
        return res.data;
      };

      let data: any;
      try {
        data = await doSignUp();
      } catch (signUpErr: any) {
        if (isUserAlreadyRegisteredError(signUpErr)) {
          const { data: cleanRes } = await supabase.functions.invoke("clean-orphan-signup", {
            body: { email: cleanEmail, phone: cleanPhone },
          });
          if (cleanRes?.active) {
            throw new Error("Este e-mail ou telefone já possui uma conta ativa no sistema.");
          }
          if (cleanRes?.cleaned) {
            data = await doSignUp();
          } else {
            // Se já existe, tentar login imediato com a senha digitada
            let signInRes = await supabase.auth.signInWithPassword({
              email: cleanEmail,
              password: form.password,
            });
            if (signInRes.error && /email not confirmed/i.test(signInRes.error.message || "")) {
              try {
                await (supabase as any).rpc("confirm_user_email", { p_email: cleanEmail });
                signInRes = await supabase.auth.signInWithPassword({
                  email: cleanEmail,
                  password: form.password,
                });
              } catch {}
            }
            if (signInRes.data?.user) {
              data = signInRes.data;
            } else {
              throw new Error(USER_ALREADY_REGISTERED_MESSAGE);
            }
          }
        } else {
          throw signUpErr;
        }
      }

      let createdUserId: string | null = null;
      if (data?.user) {
        createdUserId = data.user.id;

        if (data.session) {
          try {
            await supabase.auth.setSession(data.session);
          } catch (sessionErr) {
            console.warn("[RegisterDriver] setSession non-blocking warning:", sessionErr);
          }
        } else {
          try {
            let loginRes = await supabase.auth.signInWithPassword({
              email: cleanEmail,
              password: form.password,
            });
            if (loginRes.error && /email not confirmed/i.test(loginRes.error.message || "")) {
              await (supabase as any).rpc("confirm_user_email", { p_email: cleanEmail });
              loginRes = await supabase.auth.signInWithPassword({
                email: cleanEmail,
                password: form.password,
              });
            }
            if (loginRes.data?.session) {
              await supabase.auth.setSession(loginRes.data.session);
            }
          } catch (loginErr) {
            console.warn("[RegisterDriver] auto-login fallback warning:", loginErr);
          }
        }

        let photoUrl: string | null = null;

        // Upload photo safely
        if (photoFile) {
          const ext = photoFile.name.split(".").pop() || "jpg";
          const path = `${data.user.id}/photo_${Date.now()}.${ext}`;
          const { error: uploadError } = await supabase.storage
            .from("driver-photos")
            .upload(path, photoFile, { upsert: true });

          if (uploadError) {
            console.warn("[RegisterDriver] Storage upload warning:", uploadError.message);
            toast.warning("Não foi possível enviar a foto agora, mas seu cadastro continuará.");
          } else {
            const { data: urlData } = supabase.storage.from("driver-photos").getPublicUrl(path);
            photoUrl = urlData.publicUrl;
          }
        }

        // Upsert profile
        const { error: profileErr } = await supabase.from("profiles").upsert(
          {
            user_id: data.user.id,
            phone: cleanPhone,
            full_name: form.fullName.trim(),
            role: "driver",
          } as any,
          { onConflict: "user_id" }
        );
        if (profileErr) console.warn("[RegisterDriver] Profile upsert warning:", profileErr.message);

        // Insert or update driver profile
        const driverPayload = {
          user_id: data.user.id,
          full_name: form.fullName.trim(),
          phone: cleanPhone,
          cpf: cleanCpf || null,
          vehicle_type: form.vehicleType,
          vehicle_plate: form.vehiclePlate ? form.vehiclePlate.trim() : null,
          pix_key: form.pixKey ? form.pixKey.trim() : null,
          pix_key_type: form.pixKeyType || null,
          photo_url: photoUrl,
        };

        // Garante que há sessão ativa antes de inserir na tabela protegida por RLS
        const { data: sessionCheck } = await supabase.auth.getSession();
        if (!sessionCheck?.session) {
          try {
            await (supabase as any).rpc("confirm_user_email", { p_email: cleanEmail });
            const retrySignIn = await supabase.auth.signInWithPassword({
              email: cleanEmail,
              password: form.password,
            });
            if (retrySignIn.data?.session) {
              await supabase.auth.setSession(retrySignIn.data.session);
            }
          } catch {}
        }

        const { data: existingDriverRow } = await supabase
          .from("drivers")
          .select("id")
          .eq("user_id", data.user.id)
          .maybeSingle();

        const { error: driverErr } = existingDriverRow
          ? await supabase.from("drivers").update(driverPayload as any).eq("user_id", data.user.id)
          : await supabase.from("drivers").insert(driverPayload as any);

        if (driverErr) {
          throw new Error(`Erro ao salvar dados do motorista: ${driverErr.message}`);
        }

        // Assign user role (trigger fallback)
        const { error: roleErr } = await supabase
          .from("user_roles")
          .upsert({ user_id: data.user.id, role: "driver" as any }, { onConflict: "user_id,role" });
        if (roleErr) {
          console.warn("[RegisterDriver] user_roles upsert warning:", roleErr);
        }

        localStorage.setItem("cached_user_role", "driver");
        localStorage.setItem("lastRoute", "/entregador");
        sessionStorage.setItem("authRedirectDone", data.user.id);
      }

      toast.success("Cadastro de entregador realizado com sucesso!");
      navigate("/entregador");
    } catch (error: any) {
      toast.error(getFriendlySignUpErrorMessage(error, "Erro no cadastro"));
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-background flex flex-col">
      <div className="bg-primary text-primary-foreground px-4 pt-10 pb-16 rounded-b-3xl">
        <div className="flex items-center justify-between mb-4">
          <button onClick={() => navigate("/auth")}><ArrowLeft className="w-5 h-5" /></button>
          <img src={logoDuarte} alt="Duarte Delivery" className="h-10 object-contain cursor-pointer" onClick={() => navigate("/")} />
        </div>
        <h1 className="text-3xl font-extrabold flex items-center gap-2"><Bike className="w-8 h-8" /> Cadastro Entregador</h1>
        <p className="opacity-80 mt-1">Comece a entregar e ganhar dinheiro</p>
      </div>

      <motion.div initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }} className="px-4 -mt-8 max-w-lg mx-auto w-full pb-8">
        <div className="bg-card rounded-2xl p-6 shadow-lg border border-border/50">
          <form onSubmit={handleSubmit} className="space-y-4">
            <h3 className="font-bold text-foreground">Dados Pessoais</h3>

            {/* Photo upload */}
            <div className="flex flex-col items-center gap-3">
              <div
                onClick={() => cameraInputRef.current?.click()}
                className={`w-28 h-28 rounded-full bg-muted border-2 border-dashed flex items-center justify-center cursor-pointer transition-colors overflow-hidden ${photoPreview ? "border-primary" : "border-destructive/60 hover:border-primary"}`}
              >
                {photoPreview ? (
                  <img src={photoPreview} alt="Foto" className="w-full h-full object-cover" />
                ) : (
                  <Camera className="w-8 h-8 text-muted-foreground" />
                )}
              </div>
              <input
                ref={cameraInputRef}
                type="file"
                accept="image/jpeg,image/png"
                capture="user"
                className="hidden"
                onChange={handlePhotoChange}
              />
              <input
                ref={fileInputRef}
                type="file"
                accept="image/jpeg,image/png"
                className="hidden"
                onChange={handlePhotoChange}
              />

              <div className="flex gap-2 flex-wrap justify-center">
                <Button type="button" variant="default" size="sm" className="rounded-xl gap-1" onClick={() => cameraInputRef.current?.click()}>
                  <Camera className="w-3 h-3" /> Tirar foto
                </Button>
                <Button type="button" variant="outline" size="sm" className="rounded-xl gap-1" onClick={() => fileInputRef.current?.click()}>
                  <Upload className="w-3 h-3" /> Enviar do dispositivo
                </Button>
                {photoPreview && (
                  <Button type="button" variant="ghost" size="sm" className="rounded-xl text-destructive" onClick={() => { setPhotoFile(null); setPhotoPreview(null); }}>
                    Remover
                  </Button>
                )}
              </div>
              <p className={`text-xs ${photoFile ? "text-muted-foreground" : "text-destructive"}`}>
                {photoFile ? "Foto pronta para envio" : "Foto obrigatória — JPG ou PNG (máx. 5MB), ou tire uma selfie pela câmera"}
              </p>

            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="space-y-2">
                <Label>Nome completo</Label>
                <div className="relative"><User className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
                  <Input placeholder="Seu nome" value={form.fullName} onChange={(e) => handleChange("fullName", e.target.value)} className="pl-10 rounded-xl h-11" required />
                </div>
              </div>
              <div className="space-y-2"><Label>CPF</Label><Input placeholder="000.000.000-00" value={form.cpf} onChange={(e) => handleChange("cpf", e.target.value)} className="rounded-xl h-11" /></div>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="space-y-2"><Label>E-mail</Label><div className="relative"><Mail className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" /><Input type="email" placeholder="seu@email.com" value={form.email} onChange={(e) => handleChange("email", e.target.value)} className="pl-10 rounded-xl h-11" required /></div></div>
              <div className="space-y-2"><Label>Telefone</Label><div className="relative"><Phone className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" /><Input placeholder="(00) 00000-0000" value={form.phone} onChange={(e) => handleChange("phone", e.target.value)} className="pl-10 rounded-xl h-11" required /></div></div>
            </div>
            <div className="space-y-2"><Label>Senha</Label><div className="relative"><Lock className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" /><Input type="password" placeholder="••••••••" value={form.password} onChange={(e) => handleChange("password", e.target.value)} className="pl-10 rounded-xl h-11" required minLength={6} /></div></div>

            <h3 className="font-bold text-foreground pt-2">Veículo</h3>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="space-y-2"><Label>Tipo de veículo</Label>
                <Select value={form.vehicleType} onValueChange={(v) => handleChange("vehicleType", v)}>
                  <SelectTrigger className="rounded-xl h-11"><SelectValue /></SelectTrigger>
                  <SelectContent><SelectItem value="moto">🏍️ Moto</SelectItem><SelectItem value="bicicleta">🚲 Bicicleta</SelectItem><SelectItem value="carro">🚗 Carro</SelectItem><SelectItem value="a_pe">🚶 A pé</SelectItem></SelectContent>
                </Select>
              </div>
              <div className="space-y-2"><Label>Placa (se aplicável)</Label><Input placeholder="ABC-1234" value={form.vehiclePlate} onChange={(e) => handleChange("vehiclePlate", e.target.value)} className="rounded-xl h-11" /></div>
            </div>


            <h3 className="font-bold text-foreground pt-2 flex items-center gap-2">💰 Chave PIX</h3>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="space-y-2"><Label>Tipo de chave</Label>
                <Select value={form.pixKeyType} onValueChange={(v) => handleChange("pixKeyType", v)}>
                  <SelectTrigger className="rounded-xl h-11"><SelectValue /></SelectTrigger>
                  <SelectContent><SelectItem value="cpf">CPF</SelectItem><SelectItem value="phone">Telefone</SelectItem><SelectItem value="email">E-mail</SelectItem><SelectItem value="random">Aleatória</SelectItem></SelectContent>
                </Select>
              </div>
              <div className="space-y-2"><Label>Chave PIX</Label><Input placeholder="Sua chave PIX" value={form.pixKey} onChange={(e) => handleChange("pixKey", e.target.value)} className="rounded-xl h-11" /></div>
            </div>

            <Button type="submit" className="w-full rounded-xl h-12 font-bold text-base" disabled={loading}>
              {loading ? "Cadastrando..." : "Cadastrar como Entregador"}
            </Button>
          </form>
          <p className="text-center text-sm text-muted-foreground mt-4">
            Já tem conta?{" "}<button onClick={() => navigate("/auth")} className="text-primary font-semibold">Faça login</button>
          </p>
        </div>
      </motion.div>
    </div>
  );
};

export default RegisterDriver;
